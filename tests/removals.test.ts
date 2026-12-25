/** What the app asks the agent service to remove, and how it keeps asking. The service's own side is in agents/tests. */
import { createServer, type IncomingHttpHeaders } from 'node:http';
import type { AddressInfo } from 'node:net';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AgentProvider } from '../server/agents/provider';
import { createApp } from '../server/app';
import { newViz, PASSWORD, setup, signUp, visitor, type Client } from './helpers';

const APP_KEY = 'a'.repeat(40);
const CHART = { datasetId: 'ds-sales', name: 'Mine', chartType: 'bar', head: 0, steps: [], exampleId: null, chat: [] };

/** A stand-in for the service's POST /v1/forget, on this computer. */
async function fakeService() {
  const asked: { path: string; headers: IncomingHttpHeaders; body: any }[] = [];
  const state = { status: 200 };
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', (part) => (body += part));
    req.on('end', () => {
      asked.push({ path: `${req.method} ${req.url}`, headers: req.headers, body: JSON.parse(body) });
      res.writeHead(state.status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(state.status === 200 ? { forgotten: true } : { error: 'no' }));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { asked, state, url, close: () => new Promise((resolve) => { server.close(resolve); server.closeAllConnections(); }) };
}

let t: Awaited<ReturnType<typeof setup>>;
let service: Awaited<ReturnType<typeof fakeService>>;
afterEach(async () => {
  vi.restoreAllMocks();
  await service?.close();
  await t.db.close();
});

async function start(agents: AgentProvider | null = null, removalSweepMs = 60 * 60_000) {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  service = await fakeService();
  t = await setup({ agents, config: { agents: { url: service.url, client: 'vizpilot', appKey: APP_KEY, passKey: 'p'.repeat(40) }, removalSweepMs } });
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
    expect(service.asked.map((a) => [a.headers['x-org-id'], a.body])).toEqual(guests.map((user_id) => ['guests', { user_id }]));
    expect(await owed()).toEqual([]);
    // No message left, so the assistant is never asked, and there is nothing to remove.
    await send().expect(403);
    expect(service.asked).toHaveLength(2);
    expect(await owed()).toEqual([]);
  });

  it('is answered when the service can’t remove it yet', async () => {
    await start({ reply: async () => 'Seen.' });
    service.state.status = 500;
    expect((await send()).body.visualization.chat.at(-1).content).toBe('Seen.');
    expect(await owed()).toMatchObject([{ org_id: 'guests', attempts: 1 }]);
    expect(await t.db.query('SELECT 1 FROM users')).toEqual([]);
  });

  it('left behind by a crash is removed there too', async () => {
    await start({ reply: async () => 'Seen.' });
    service.state.status = 500;
    await t.db.query(`INSERT INTO users (id, email, name, created_at) VALUES ('guest-old', 'old@guest.invalid', 'Guest', now() - interval '1 hour')`);
    await send().expect(200);
    expect((await owed()).map((r) => r.user_id)).toContain('guest-old');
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
