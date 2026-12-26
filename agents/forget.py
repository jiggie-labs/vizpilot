"""VizPilot's one addition to its copy of MultiPaaS: POST /v1/forget removes what the service keeps about someone.

MultiPaaS is another project, so nothing of it is changed. This starts it as `python -m agent_service` does, with one route more.
The route is behind the service's own guard, so it takes the same app key as every other one. It relies on the tables in
multipaas/engine/store.py: check them when taking a newer MultiPaaS (agents/tests tries it).
"""
import runpy
from contextlib import asynccontextmanager
from typing import Annotated, Optional

import asyncpg
from fastapi import FastAPI, Header
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict, Field

import agent_service.app
from agent_service.config import Settings
from multipaas.engine.api import ID
from multipaas.engine.store import today

GUESTS = "guests"  # The company that everyone without an account shares (server/routes/guest-chat.ts)
NOBODY = "~deleted"  # Where a removed company's spending goes. No company can have this name: it doesn't match ID
KEPT = "1 hour"  # How long someone removed is turned away: longer than a request can still be on its way

# Removing rows is enough for a run in progress: it only ever updates its own row, and stops when that is gone. Two things can
# still write afterwards. A request that was on its way adds a run, so that is refused. A model call that was in progress adds
# its cost, so that goes under no name.
SCHEMA = f"""
CREATE TABLE IF NOT EXISTS vizpilot_forgotten (
    org_id text NOT NULL, user_id text NOT NULL, at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (org_id, user_id));
CREATE OR REPLACE FUNCTION vizpilot_refuse_run() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF EXISTS (SELECT 1 FROM vizpilot_forgotten WHERE org_id = NEW.org_id AND user_id IN ('', NEW.doc->>'user_id')
               AND at > now() - interval '{KEPT}') THEN
        RAISE EXCEPTION 'This run was asked for by someone who has been removed';
    END IF;
    RETURN NEW;
END $$;
CREATE OR REPLACE TRIGGER vizpilot_refuse_run BEFORE INSERT ON agent_runs FOR EACH ROW EXECUTE FUNCTION vizpilot_refuse_run();
CREATE OR REPLACE FUNCTION vizpilot_unname_spend() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF EXISTS (SELECT 1 FROM vizpilot_forgotten WHERE org_id = NEW.org_id AND user_id = '' AND at > now() - interval '{KEPT}') THEN
        NEW.org_id := '{NOBODY}';
    END IF;
    RETURN NEW;
END $$;
CREATE OR REPLACE TRIGGER vizpilot_unname_spend BEFORE INSERT ON agent_spend FOR EACH ROW EXECUTE FUNCTION vizpilot_unname_spend();
"""


async def _connect(url: str) -> asyncpg.Connection:
    return await asyncpg.connect(url, statement_cache_size=0, timeout=30)  # A pooled address can't keep prepared statements


async def _tidy(connection: asyncpg.Connection) -> None:
    """What was only needed for a while: who to turn away, and the spending of removed companies once its day is over."""
    await connection.execute(f"DELETE FROM vizpilot_forgotten WHERE at <= now() - interval '{KEPT}'")
    await connection.execute("DELETE FROM agent_spend WHERE org_id = $1 AND day < $2::text::date", NOBODY, today())


async def prepare(url: str) -> None:
    """After the service has made its own tables."""
    connection = await _connect(url)
    try:
        async with connection.transaction():
            await connection.execute("SELECT pg_advisory_xact_lock(7241001)")  # The service's lock for its tables
            await connection.execute(SCHEMA)
            await _tidy(connection)
    finally:
        await connection.close()


async def forget(url: str, org: str, user: str) -> None:
    """`user` empty: everything of the company. Doing it again changes nothing."""
    connection = await _connect(url)
    try:
        async with connection.transaction():
            # The lock that adding a run takes, so that none slips in beside this
            await connection.execute("SELECT pg_advisory_xact_lock(hashtextextended($1, 7241))", org)
            await connection.execute(
                "INSERT INTO vizpilot_forgotten (org_id, user_id) VALUES ($1, $2) ON CONFLICT (org_id, user_id) DO UPDATE SET at = now()",
                org, user)
            # The changes a run made (agent_actions) go with it
            if user:
                await connection.execute("DELETE FROM agent_runs WHERE org_id = $1 AND doc->>'user_id' = $2", org, user)
            else:
                await connection.execute("DELETE FROM agent_runs WHERE org_id = $1", org)
                await connection.execute("SELECT pg_advisory_xact_lock(7241002)")  # The service's lock for spending
                # Today's cost still counts towards the limit for everyone, or removing an account would free it up again
                await connection.execute(
                    "INSERT INTO agent_spend (day, org_id, usd) SELECT day, $2, usd FROM agent_spend WHERE org_id = $1 AND day >= $3::text::date "
                    "ON CONFLICT (day, org_id) DO UPDATE SET usd = agent_spend.usd + excluded.usd", org, NOBODY, today())
                await connection.execute("DELETE FROM agent_spend WHERE org_id = $1", org)
            await _tidy(connection)
    finally:
        await connection.close()


class Forget(BaseModel):
    model_config = ConfigDict(extra="forbid")

    user_id: Optional[str] = Field(None, pattern=ID)  # Only this person's records, within a company that many share


def add(app: FastAPI, url: str) -> None:
    started = app.router.lifespan_context

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        async with started(app) as state:
            await prepare(url)
            yield state

    app.router.lifespan_context = lifespan

    @app.post("/v1/forget", summary="Remove everything about a company, or about one person in it")
    async def remove(body: Forget, org: Annotated[str, Header(alias="X-Org-Id", pattern=ID)]):
        if org == GUESTS and not body.user_id:
            # It would take away the spending limit that all guests share
            return JSONResponse({"error": "Guests are removed one at a time"}, 422)
        await forget(url, org, body.user_id or "")
        return {"forgotten": True}


_create = agent_service.app.create_app


def create_app(settings: Optional[Settings] = None, service=None) -> FastAPI:
    settings = settings or Settings()
    app = _create(settings, service)
    if settings.database_url:  # Without one, runs are only in memory and gone at a restart
        add(app, settings.database_url.get_secret_value())
    return app


if __name__ == "__main__":
    agent_service.app.create_app = create_app
    runpy.run_module("agent_service", run_name="__main__")
