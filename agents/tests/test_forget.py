"""forget.py, on the real engine and a real Postgres. agents/test.sh runs it."""
import asyncio
import os
import sys
import uuid
from contextlib import asynccontextmanager
from pathlib import Path

import asyncpg
import httpx
import pytest
from pydantic_ai.messages import ModelResponse, ToolCallPart
from pydantic_ai.models.function import FunctionModel

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
os.environ["PYDANTIC_AI_NO_BANNER"] = "1"

import forget  # noqa: E402
from agent_service.config import Settings  # noqa: E402
from multipaas.engine import models  # noqa: E402
from multipaas.engine.agents import load  # noqa: E402
from multipaas.engine.runner import Service  # noqa: E402
from multipaas.engine.store import make_store  # noqa: E402

KEY = "a" * 40
AGENTS = load(Path(__file__).resolve().parent.parent / "agents.json")
AGENTS["viz"] = AGENTS["viz"].model_copy(update={"scope": None})  # The check of a message is one more model call, and not what is tried here


@pytest.fixture
def database():
    """A database of this test's own."""
    server = os.environ["TEST_DATABASE_URL"]
    name = f"forget_{uuid.uuid4().hex}"

    async def run(sql):
        connection = await asyncpg.connect(server)
        try:
            await connection.execute(sql)
        finally:
            await connection.close()

    asyncio.run(run(f"CREATE DATABASE {name}"))
    yield f"{server.rsplit('/', 1)[0]}/{name}"
    asyncio.run(run(f"DROP DATABASE {name} WITH (FORCE)"))


class Tools:
    """The app's side of a tool call."""

    async def call(self, run, tool, arguments):
        return {"chart": f"What was read from the chart of {run['user_id']}"}

    async def close(self):
        pass


class Model:
    """Looks at the chart, then answers. `hold` keeps the answer back until `release`."""

    def __init__(self):
        self.hold, self.holding, self.release = False, asyncio.Event(), asyncio.Event()

        async def answer(messages, info):
            if len(messages) == 1:
                return ModelResponse(parts=[ToolCallPart("look_at_chart", {})])
            if self.hold:
                self.holding.set()
                await self.release.wait()
            return ModelResponse(parts=[ToolCallPart("finish", {"outcome": "answered", "answer": "An answer"})])

        self.function = FunctionModel(answer, model_name="test")


@asynccontextmanager
async def serving(database, model=None, **more):
    settings = Settings(client="vizpilot", agents_file="unused", tools_url="http://127.0.0.1:1/t", app_key=KEY, pass_key="p" * 40,
                        database_url=database, model="priced", model_api_key="k", **more)
    model = model or Model()
    service = Service(settings, AGENTS, make_store(database), Tools(), model=model.function)
    app = forget.create_app(settings, service)
    async with app.router.lifespan_context(app):
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://agents", headers={"Authorization": f"Bearer {KEY}"}) as http:
            connection = await asyncpg.connect(database)
            try:
                yield Api(http, service, model, connection)
            finally:
                await connection.close()


class Api:
    def __init__(self, http, service, model, db):
        self.http, self.service, self.model, self.db = http, service, model, db

    async def ask(self, org, user=None, message="What is in my chart?", request_id=None, wait=10):
        body = {"request_id": request_id or uuid.uuid4().hex, "agent": "viz", "user_id": user or org, "message": message}
        return await self.http.post(f"/v1/runs?wait={wait}", json=body, headers={"X-Org-Id": org})

    async def forget(self, org, user=None, **more):
        return await self.http.post("/v1/forget", json={"user_id": user} if user else {}, headers={"X-Org-Id": org, **more})

    async def holds(self):
        """Every row of every table, as text."""
        tables = [r[0] for r in await self.db.fetch("SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY 1")]
        return {t: sorted([r[0] for r in await self.db.fetch(f"SELECT to_jsonb(x)::text FROM {t} x")]) for t in tables}

    async def spent(self):
        return {r["org_id"]: r["usd"] for r in await self.db.fetch("SELECT org_id, sum(usd) AS usd FROM agent_spend GROUP BY org_id")}


def scenario(test):
    """Each test is one piece of async work."""
    def run(database):
        asyncio.run(test(database))
    run.__name__ = test.__name__
    return run


@scenario
async def test_one_account_goes_and_nobody_else(database):
    async with serving(database) as api:
        assert (await api.ask("bo", message="Bo asks this")).json()["status"] == "done"
        theirs = await api.holds()
        assert (await api.ask("ann", message="Ann asks this")).json()["status"] == "done"
        await api.db.execute("INSERT INTO agent_actions (key, run_id, state, result) SELECT 'k', id, 'done', '{}' FROM agent_runs WHERE org_id = 'ann'")
        assert "Ann asks this" in str(await api.holds())
        assert "What was read from the chart of ann" in str(await api.holds())
        spent = await api.spent()

        response = await api.forget("ann")
        assert (response.status_code, response.json()) == (200, {"forgotten": True})
        after = await api.holds()
        for table in ("agent_runs", "agent_actions"):
            assert after[table] == theirs[table]
        assert "ann" not in str({**after, "vizpilot_forgotten": []})
        # What she spent today still counts, under no name
        assert await api.spent() == {"bo": pytest.approx(spent["bo"]), forget.NOBODY: pytest.approx(spent["ann"])}

        # Again changes nothing
        assert (await api.forget("ann")).status_code == 200
        assert {**await api.holds(), "vizpilot_forgotten": []} == {**after, "vizpilot_forgotten": []}
        assert (await api.forget("never-was")).status_code == 200


@scenario
async def test_wrong_or_missing_key(database):
    async with serving(database) as api:
        await api.ask("ann")
        before = await api.holds()
        for authorization in ("", "Bearer " + "b" * 40, f"Basic {KEY}", "Bearer " + "p" * 40):
            assert (await api.forget("ann", Authorization=authorization)).status_code == 401
        assert (await api.http.post("/v1/forget", json={})).status_code == 422  # No company
        assert (await api.http.post("/v1/forget", json={"org": "ann"}, headers={"X-Org-Id": "bo"})).status_code == 422
        assert (await api.forget(forget.NOBODY)).status_code == 422
        assert await api.holds() == before


@scenario
async def test_guests_go_one_at_a_time_and_their_shared_spending_stays(database):
    async with serving(database) as api:
        await api.ask("guests", "guest-1", message="First guest")
        await api.ask("guests", "guest-2", message="Second guest")
        spent = await api.spent()
        assert (await api.forget("guests", "guest-1")).status_code == 200
        held = str((await api.holds())["agent_runs"])
        assert "First guest" not in held and "Second guest" in held
        assert await api.spent() == spent
        # All of them at once would take the limit away with it
        assert (await api.forget("guests")).status_code == 422
        assert await api.spent() == spent
        assert (await api.ask("guests", "guest-3")).json()["status"] == "done"


@scenario
async def test_a_run_in_progress_leaves_nothing(database):
    async with serving(database) as api:
        api.model.hold = True
        run = (await api.ask("ann", message="Ann asks this", wait=0)).json()
        await asyncio.wait_for(api.model.holding.wait(), 10)
        assert (await api.forget("ann")).status_code == 200
        api.model.release.set()
        await api.service.rest(run["id"], 10)
        after = await api.holds()
        assert after["agent_runs"] == [] and after["agent_actions"] == []
        assert "ann" not in str({**after, "vizpilot_forgotten": []})
        # The call that was in progress was paid for, under no name
        assert list(await api.spent()) == [forget.NOBODY]
        assert sum((await api.spent()).values()) > 0


@scenario
async def test_a_request_that_arrives_late_is_turned_away(database):
    async with serving(database) as api:
        await api.forget("ann")
        await api.forget("guests", "guest-1")
        for response in (await api.ask("ann"), await api.ask("guests", "guest-1")):
            assert response.status_code == 500
        assert (await api.holds())["agent_runs"] == []
        assert (await api.ask("guests", "guest-2")).status_code == 200
        # For an hour, which no request outlasts
        await api.db.execute("UPDATE vizpilot_forgotten SET at = now() - interval '2 hours'")
        await api.forget("bo")
        assert [r["org_id"] for r in await api.db.fetch("SELECT org_id FROM vizpilot_forgotten")] == ["bo"]


@scenario
async def test_the_daily_limit_still_counts_what_a_removed_account_spent(database):
    async with serving(database, usd_per_day=0.01, usd_per_day_per_company=0.01) as api:
        await api.ask("ann")
        # Nearly all of the day's money
        await api.db.execute("UPDATE agent_spend SET usd = 0.01 - $1", models.RESERVED / 2)
        await api.db.execute("INSERT INTO agent_spend (day, org_id, usd) VALUES (current_date - 3, 'ann', 0.5)")
        assert (await api.forget("ann")).status_code == 200
        assert [r["org_id"] for r in await api.db.fetch("SELECT org_id FROM agent_spend")] == [forget.NOBODY]
        refused = (await api.ask("new-account")).json()
        assert (refused["status"], refused["reason"]) == ("failed", "Today's cost limit is reached")


@scenario
async def test_it_starts_again_on_its_own_tables_and_clears_yesterday(database):
    async with serving(database) as api:
        await api.ask("bo")
    connection = await asyncpg.connect(database)
    await connection.execute("INSERT INTO agent_spend (day, org_id, usd) VALUES (current_date - 3, $1, 1)", forget.NOBODY)
    await connection.close()
    async with serving(database) as api:
        assert [r["org_id"] for r in await api.db.fetch("SELECT org_id FROM agent_spend")] == ["bo"]
        assert len((await api.holds())["agent_runs"]) == 1


@scenario
async def test_what_the_app_is_answered_when_a_run_is_removed_under_it(database):
    """server/agents/service.ts counts these in the day's shares."""
    async with serving(database) as api:
        api.model.hold = True
        request_id = uuid.uuid4().hex
        waiting = asyncio.create_task(api.ask("ann", request_id=request_id, wait=10))
        await asyncio.wait_for(api.model.holding.wait(), 10)
        assert (await api.forget("ann")).status_code == 200
        api.model.release.set()
        response = await waiting
        assert (response.status_code, response.json()) == (404, {"error": "No such run"})
        # The same request again, as after a dropped connection
        assert (await api.ask("ann", request_id=request_id)).status_code == 500
        stop = await api.http.post(f"/v1/runs/{'a' * 32}/stop", json={"by": "ann"}, headers={"X-Org-Id": "ann"})
        assert stop.status_code == 404
        assert (await api.holds())["agent_runs"] == []
