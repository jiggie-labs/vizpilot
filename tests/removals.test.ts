/** What the app asks the agent service to remove, and how it keeps asking. The service's own side is in agents/tests. */
import { createServer, type IncomingHttpHeaders } from 'node:http';
import type { AddressInfo } from 'node:net';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AgentProvider } from '../server/agents/provider';
import { IDLE_MS, Removals } from '../server/agents/removals';
import { HOLD_SECONDS } from '../server/agents/share';
import { createApp } from '../server/app';
import { newViz, PASSWORD, setup, signUp, visitor, type Client } from './helpers';

const APP_KEY = 'a'.repeat(40);
/** For a machine that is busy. */
const PATIENCE = { timeout: 10_000 };
const CHART = { datasetId: 'ds-sales', name: 'Mine', chartType: 'bar', head: 0, steps: [], exampleId: null, chat: [] };

/** A stand-in for the service's POST /v1/forget, on this computer. */
async function fakeService() {
  const asked: { path: string; headers: IncomingHttpHeaders; body: any }[] = [];
  const state = { status: 200, silent: false };
  /** What POST /v1/runs does: nothing until the test answers. */
  const runs: { answer: (status: number, body: object) => void; drop: () => void }[] = [];
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', (part) => (body += part));
    req.on('end', () => {
      if (req.url!.startsWith('/v1/runs')) {
        runs.push({
          answer: (status, reply) => res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(reply)),
          drop: () => void req.socket.destroy(),
        });
        return;
      }
      asked.push({ path: `${req.method} ${req.url}`, headers: req.headers, body: JSON.parse(body) });
      if (state.silent) return;
      res.writeHead(state.status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(state.status === 200 ? { forgotten: true } : { error: 'no' }));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { asked, runs, state, url, close: () => new Promise((resolve) => { server.close(resolve); server.closeAllConnections(); }) };
}

type Run = Awaited<ReturnType<typeof fakeService>>['runs'][number];
let t: Awaited<ReturnType<typeof setup>>;
let service: Awaited<ReturnType<typeof fakeService>>;
afterEach(async () => {
  vi.restoreAllMocks();
  await service?.close();
  await t.db.close();
});

/** `'own'`: the app's own client of the service. */
async function start(agents: AgentProvider | 'own' | null = null, removalSweepMs = 60 * 60_000) {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  service = await fakeService();
  t = await setup({ agents: agents === 'own' ? undefined : agents, config: { agents: { url: service.url, client: 'vizpilot', appKey: APP_KEY, passKey: 'p'.repeat(40) }, removalSweepMs } });
}

const remove = (user: Client, email: string, password = PASSWORD) =>
  request(t.app).delete('/api/account').set('X-Requested-With', 'vizpilot').set('Cookie', user.cookie).send({ email, password });
const owed = () => t.db.query('SELECT org_id, user_id, attempts FROM agent_removals ORDER BY org_id, user_id');
const nowDue = () => t.db.query('UPDATE agent_removals SET next_at = now()');
/** A later start of the app, which looks on its first request. */
const laterRequest = async () => {
  const config = { ...t.config, removalSweepMs: 0 };
  await request(createApp({ db: t.db, config, agents: null })).get('/api/health').expect(200);
};

describe('removing the agent service’s records', () => {
  it('is asked for as soon as an account is deleted, for that account alone, with the app key', async () => {
    await start();
    await signUp(t.app, 'bo@example.com');
    const ann = await signUp(t.app, 'ann@example.com');
    expect((await remove(ann, 'ann@example.com', 'not-the-password')).status).toBe(403);
    expect(await owed()).toEqual([]);
    await remove(ann, 'ann@example.com').expect(200);
    expect(service.asked).toHaveLength(1);
    expect(service.asked[0]).toMatchObject({ path: 'POST /v1/forget', body: {} });
    expect(service.asked[0]!.headers).toMatchObject({ authorization: `Bearer ${APP_KEY}`, 'x-org-id': ann.id });
    expect(await owed()).toEqual([]);
  });

  it('doesn’t hold up a deletion when the service is down, and is asked again until it is done', async () => {
    await start();
    const ann = await signUp(t.app, 'ann@example.com');
    const url = t.config.agents!.url;
    t.config.agents!.url = 'http://127.0.0.1:1';
    await remove(ann, 'ann@example.com').expect(200);
    expect(await t.db.query('SELECT 1 FROM users')).toEqual([]);
    expect(await owed()).toEqual([{ org_id: ann.id, user_id: '', attempts: 1 }]);

    // Back, but from before the route was added.
    t.config.agents!.url = url;
    service.state.status = 404;
    // Not before its time.
    await laterRequest();
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(service.asked).toEqual([]);
    await nowDue();
    await laterRequest();
    await vi.waitFor(async () => expect(await owed()).toEqual([{ org_id: ann.id, user_id: '', attempts: 2 }]));
    await vi.waitFor(() => expect(service.asked).toHaveLength(1));
    // Each failure puts it further off.
    const [row] = await t.db.query('SELECT next_at > now() + interval \'90 seconds\' AS later FROM agent_removals');
    expect(row!.later).toBe(true);

    service.state.status = 200;
    await nowDue();
    await laterRequest();
    await vi.waitFor(async () => expect(await owed()).toEqual([]));
    expect(service.asked.map((a) => a.headers['x-org-id'])).toEqual([ann.id, ann.id]);
  });

  it('ends a round at the first failure', async () => {
    await start();
    service.state.status = 500;
    await t.db.query(`INSERT INTO agent_removals (org_id) VALUES ('one'), ('two')`);
    await laterRequest();
    await vi.waitFor(() => expect(service.asked).toHaveLength(1));
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(service.asked).toHaveLength(1);
    expect((await owed()).map((r) => r.attempts).sort()).toEqual([0, 1]);
  });

  it('is noted even where no service is set, so that nothing owed is forgotten', async () => {
    t = await setup();
    const ann = await signUp(t.app, 'ann@example.com');
    await remove(ann, 'ann@example.com').expect(200);
    expect(await owed()).toEqual([{ org_id: ann.id, user_id: '', attempts: 0 }]);
  });
});

describe('a guest’s message', () => {
  const send = () => request(t.app).post('/api/guest/chat').set('X-Requested-With', 'vizpilot')
    .field('message', 'group by product').field('chart', JSON.stringify(CHART));

  it('is removed at the service after its answer, by its own number and not the company all guests share', async () => {
    const guests: string[] = [];
    await start({ reply: async ({ userId }) => (guests.push(userId), 'Seen.') });
    await send().expect(200);
    await send().expect(200);
    await vi.waitFor(async () => expect(await owed()).toEqual([]));
    expect(service.asked.map((a) => [a.headers['x-org-id'], a.body])).toEqual(guests.map((user_id) => ['guests', { user_id }]));
    // No message left, so the assistant is never asked, and there is nothing to remove.
    await send().expect(403);
    expect(service.asked).toHaveLength(2);
    expect(await owed()).toEqual([]);
  });

  it('is answered when the service can’t remove it yet', async () => {
    await start({ reply: async () => 'Seen.' });
    service.state.status = 500;
    expect((await send()).body.visualization.chat.at(-1).content).toBe('Seen.');
    await vi.waitFor(async () => expect(await owed()).toMatchObject([{ org_id: 'guests', attempts: 1 }]));
    expect(await t.db.query('SELECT 1 FROM users')).toEqual([]);
  });

  it('is answered, and frees its place, while the service still hasn’t removed it', async () => {
    await start({ reply: async () => 'Seen.' });
    service.state.silent = true;
    const started = Date.now();
    // More than the three places for guests, one after another, each from its own address.
    for (let i = 1; i <= 4; i++) await send().set('X-Forwarded-For', `198.51.100.${i}`).expect(200);
    expect(Date.now() - started).toBeLessThan(6000);
    await vi.waitFor(() => expect(service.asked).toHaveLength(4));
    expect(await owed()).toHaveLength(4);
  });

  it('is answered even if clearing it away fails, and its removal stays noted', async () => {
    await start({ reply: async () => 'Seen.' });
    service.state.status = 500;
    const transaction = t.db.transaction.bind(t.db);
    vi.spyOn(t.db, 'transaction').mockImplementation((work) => transaction((tx) => work({
      ...tx,
      query: (sql, params) => {
        if (sql.startsWith('DELETE FROM tool_calls WHERE user_id')) throw new Error('the database went away');
        return tx.query(sql, params);
      },
    })));
    expect((await send()).body.visualization.chat.at(-1).content).toBe('Seen.');
    expect(await owed()).toMatchObject([{ org_id: 'guests' }]);
  });

  it('is noted before the assistant is asked, and not sent while the turn goes on', async () => {
    let during: unknown;
    await start({
      reply: async () => {
        // As a server that had stopped here would leave it, and another that starts now would see it.
        during = await t.db.query(`SELECT org_id, next_at > now() + $1::int * interval '1 second' AS later FROM agent_removals`, [HOLD_SECONDS]);
        await laterRequest();
        await new Promise((resolve) => setTimeout(resolve, 100));
        expect(service.asked).toEqual([]);
        return 'Seen.';
      },
    });
    expect((await send()).body.visualization.chat.at(-1).content).toBe('Seen.');
    expect(during).toEqual([{ org_id: 'guests', later: true }]);
    await vi.waitFor(() => expect(service.asked).toHaveLength(1));
  });

  it('left behind by a crash is removed there too', async () => {
    await start({ reply: async () => 'Seen.' });
    service.state.status = 500;
    await t.db.query(`INSERT INTO users (id, email, name, created_at) VALUES ('guest-old', 'old@guest.invalid', 'Guest', now() - interval '1 hour')`);
    await send().expect(200);
    expect((await owed()).map((r) => r.user_id)).toContain('guest-old');
    await vi.waitFor(() => expect(service.asked.length).toBeGreaterThan(0));
  });

  it('that never reaches the assistant leaves nothing owed', async () => {
    await start();
    await visitor(t.app).post('/api/guest/chat').expect(400);
    await request(t.app).post('/api/guest/chat').set('X-Requested-With', 'vizpilot')
      .field('message', 'hi').field('chart', JSON.stringify({ ...CHART, datasetId: 'nope' })).expect(404);
    expect(service.asked).toEqual([]);
  });

  it('asks the built-in assistant of an account for nothing', async () => {
    await start();
    const ann = await signUp(t.app, 'ann@example.com');
    const viz = await newViz(ann);
    await ann.post(`/api/visualizations/${viz.id}/chat`, { rev: viz.rev, message: 'group by product' }).expect(200);
    expect(await owed()).toEqual([]);
    expect(service.asked).toEqual([]);
  });
});

describe('looking for what is still owed', () => {
  it('leaves the database alone while nothing is noted, and still finds what another instance noted', async () => {
    await start();
    const removals = new Removals(t.db, t.config.agents, 0);
    const query = vi.spyOn(t.db, 'query');
    await removals.sweep();
    const looked = query.mock.calls.length;
    await removals.sweep();
    await removals.sweep();
    expect(query.mock.calls.length).toBe(looked);

    // Noted elsewhere: found within the hour, or by a restart.
    await t.db.query(`INSERT INTO agent_removals (org_id) VALUES ('elsewhere')`);
    await removals.sweep();
    expect(service.asked).toEqual([]);
    const later = Date.now() + IDLE_MS;
    vi.spyOn(Date, 'now').mockReturnValue(later);
    await removals.sweep();
    expect(service.asked.map((a) => a.headers['x-org-id'])).toEqual(['elsewhere']);

    // Noted here: found at once.
    await t.db.query(`INSERT INTO agent_removals (org_id) VALUES ('here')`);
    removals.noted();
    await removals.sweep();
    expect(service.asked).toHaveLength(2);
  });

  it('comes back when what is noted is due', async () => {
    await start();
    const removals = new Removals(t.db, t.config.agents, 0);
    await t.db.query(`INSERT INTO agent_removals (org_id, next_at) VALUES ('later', now() + interval '10 minutes')`);
    await removals.sweep();
    await t.db.query('UPDATE agent_removals SET next_at = now()');
    await removals.sweep();
    expect(service.asked).toEqual([]);
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 10 * 60_000);
    await removals.sweep();
    expect(service.asked).toHaveLength(1);
  });
});

describe('an account deleted while its message is being answered', () => {
  const counted = async () => Number((await t.db.query('SELECT coalesce(sum(used), 0) AS used FROM assistant_use'))[0]!.used);
  const gone = { error: 'No such run' };
  const failure = { error: 'Something went wrong in the service' };

  // What the app can get from the service then (agents/tests shows the service giving them).
  it.each([
    ['the run is gone when the wait ends', [(run: Run) => run.answer(404, gone)]],
    ['the connection drops, and the second try is refused', [(run: Run) => run.drop(), (run: Run) => run.answer(500, failure)]],
    ['a try arrives after the removal', [(run: Run) => run.answer(500, failure), (run: Run) => run.answer(500, failure)]],
    ['the run is still going, and is gone when told to stop',
      [(run: Run) => run.answer(200, { id: 'a'.repeat(32), status: 'running', answer: null, reason: null, outcome: null, cost_usd: 0 })]],
  ])('still counts it in the day’s shares, as the most it may cost: %s', async (_name, answers) => {
    await start('own');
    const ann = await signUp(t.app, 'ann@example.com');
    const viz = await newViz(ann);
    const chat = ann.post(`/api/visualizations/${viz.id}/chat`, { rev: viz.rev, message: 'what is this?' }).then((res) => res.status);
    await vi.waitFor(() => expect(service.runs).toHaveLength(1), PATIENCE);
    expect(await counted()).toBe(0);
    await remove(ann, 'ann@example.com').expect(200);
    for (const [i, answer] of answers.entries()) {
      await vi.waitFor(() => expect(service.runs.length).toBeGreaterThan(i), PATIENCE);
      answer(service.runs[i]!);
    }
    expect(await chat).toBe(404);
    // An account's own, its address's, and the two for new accounts.
    expect(await counted()).toBe(4 * t.config.share.hold);
    expect(await t.db.query('SELECT 1 FROM assistant_holds')).toEqual([]);
  }, 20_000);

  it('counts a run that is gone as one message even if the account can’t be seen to be', async () => {
    await start('own');
    const ann = await signUp(t.app, 'ann@example.com');
    const viz = await newViz(ann);
    const chat = ann.post(`/api/visualizations/${viz.id}/chat`, { rev: viz.rev, message: 'what is this?' }).then((res) => res.status);
    await vi.waitFor(() => expect(service.runs).toHaveLength(1), PATIENCE);
    service.runs[0]!.answer(404, gone);
    expect(await chat).toBe(200);
    expect(await counted()).toBe(4);
  });
});
