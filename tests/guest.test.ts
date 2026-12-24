/** The guest's side, with the browser's database faked, against the real server. */
import 'fake-indexeddb/auto';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { IDBFactory } from 'fake-indexeddb';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { server as api } from '../web/src/lib/api';
import { guestDb } from '../web/src/lib/guest/db';
import { guestWork, moveGuestWork } from '../web/src/lib/guest/move';
import { guestApi } from '../web/src/lib/guest/store';
import { newViz, PASSWORD, SALES, setup, signUp, visitor, type Client } from './helpers';

const LIMITS = { maxRows: 50_000, maxColumns: 20, maxBytes: 10 * 1024 * 1024 };
const guest = guestApi(() => LIMITS) as Required<ReturnType<typeof guestApi>>;

let t: Awaited<ReturnType<typeof setup>>;
let http: Server;
/** What the "browser" sends with its requests. */
let cookie = '';
const realFetch = globalThis.fetch;

beforeAll(async () => {
  t = await setup();
  http = t.app.listen(0);
  const origin = `http://127.0.0.1:${(http.address() as AddressInfo).port}`;
  // Only the app's own relative addresses: the database loads its files with fetch too.
  vi.stubGlobal('fetch', (url: unknown, init: RequestInit = {}) => (typeof url === 'string' && url.startsWith('/api/')
    ? realFetch(origin + url, { ...init, headers: { ...(init.headers as object), Cookie: cookie } })
    : realFetch(url as string, init)));
});
afterAll(async () => {
  vi.unstubAllGlobals();
  http.close();
  await t.db.close();
});
/** A browser with nothing saved in it, and no one signed in. */
beforeEach(async () => {
  cookie = '';
  const db = await guestDb();
  for (const store of ['vizs', 'datasets', 'files'] as const) {
    await db.write((await db.all<{ id: string }>(store)).map((x) => ({ store, delete: x.id })));
  }
});

const become = (user: Client) => { cookie = user.cookie; };
const upload = () => guest.upload(new File([SALES], 'my sales.csv'));
const own = async (user: Client) => (await user.get('/api/visualizations')).body.visualizations.filter((v: { example: boolean }) => !v.example);
const uploads = async (user: Client) => (await user.get('/api/datasets')).body.datasets.filter((d: { shared: boolean }) => !d.shared);

describe('a guest', () => {
  it('reads the samples and examples, and nothing anyone made', async () => {
    const ann = await signUp(t.app, 'private@example.com');
    const data = (await ann.upload('secret.csv', SALES)).body.dataset;
    const viz = await newViz(ann);
    const anyone = visitor(t.app);
    expect((await anyone.get('/api/samples/datasets')).body.datasets.map((d: { id: string }) => d.id)).toEqual(['ds-sales']);
    expect((await anyone.get('/api/samples/visualizations')).body.visualizations.map((v: { id: string }) => v.id)).toEqual(['ex-sales']);
    expect((await anyone.get('/api/samples/datasets/ds-sales/rows')).body.rows).toHaveLength(8);
    for (const url of [`/api/samples/datasets/${data.id}`, `/api/samples/datasets/${data.id}/rows`, `/api/samples/visualizations/${viz.id}`]) {
      expect((await anyone.get(url)).status).toBe(404);
    }
  });

  it('can’t write, publish, or reach the assistant on the server', async () => {
    const anyone = visitor(t.app);
    const before = await t.db.query('SELECT (SELECT count(*) FROM datasets) AS d, (SELECT count(*) FROM visualizations) AS v, (SELECT count(*) FROM chat_messages) AS c');
    const calls = [
      anyone.upload('x.csv', SALES),
      anyone.post('/api/visualizations', { datasetId: 'ds-sales' }),
      anyone.post('/api/visualizations/import', { clientId: 'x' }),
      anyone.post('/api/visualizations/ex-sales/copy'),
      anyone.post('/api/visualizations/ex-sales/actions', { rev: 1, actions: [] }),
      anyone.post('/api/visualizations/ex-sales/chat', { rev: 1, message: 'hello' }),
      anyone.post('/api/visualizations/ex-sales/publish', { rev: 1 }),
      anyone.delete('/api/visualizations/ex-sales/publish'),
      anyone.delete('/api/visualizations/ex-sales/chat'),
      anyone.delete('/api/datasets/ds-sales'),
      anyone.get('/api/datasets'),
      anyone.get('/api/datasets/ds-sales'),
      anyone.get('/api/visualizations'),
      anyone.get('/api/visualizations/ex-sales'),
      anyone.get('/api/visualizations/ex-sales/events'),
    ];
    for (const res of await Promise.all(calls)) expect(res.status).toBe(401);
    expect(await t.db.query('SELECT (SELECT count(*) FROM datasets) AS d, (SELECT count(*) FROM visualizations) AS v, (SELECT count(*) FROM chat_messages) AS c')).toEqual(before);
  });

  it('uploads, charts and changes things, all in the browser', async () => {
    const dataset = await upload();
    expect(dataset).toMatchObject({ name: 'my sales', rowCount: 8, shared: false });
    expect(await guest.rows(dataset.id)).toHaveLength(8);
    let viz = await guest.createViz({ datasetId: dataset.id, chartType: 'bar' });
    viz = await guest.actions(viz.id, viz.rev, [{ type: 'group_by', column: 'product' }]);
    expect(viz.state.chartType).toBe('grouped_bar');
    viz = await guest.head(viz.id, viz.rev, 0);
    expect(viz.state.chartType).toBe('bar');
    await expect(guest.actions(viz.id, 1, [{ type: 'group_by', column: 'product' }])).rejects.toMatchObject({ status: 409 });
    expect((await guest.viz(viz.id)).steps).toHaveLength(2);
    await expect(guest.deleteDataset(dataset.id)).rejects.toMatchObject({ code: 'in_use' });
    expect((await guest.visualizations()).map((v) => v.name)).toEqual(['Sales by region', 'Bar chart of my sales']);
    await expect(guest.publish(viz.id, viz.rev)).rejects.toMatchObject({ status: 401 });
    await expect(guest.viz('someone-elses')).rejects.toMatchObject({ status: 401 });
    expect(await guest.viz('ex-sales')).toMatchObject({ example: true });
  });

  it('gets the same words as the server for a file that can’t be read', async () => {
    await expect(guest.upload(new File(['a,b\n'], 'empty.csv'))).rejects.toMatchObject({ message: 'The file has no data rows.' });
  });
});

describe('moving a guest’s work into an account', () => {
  async function work() {
    const dataset = await upload();
    let chart = await guest.createViz({ datasetId: dataset.id, chartType: 'bar', name: 'Mine' });
    chart = await guest.actions(chart.id, chart.rev, [{ type: 'group_by', column: 'product' }]);
    chart = await guest.head(chart.id, chart.rev, 0);
    let copy = await guest.copyViz('ex-sales');
    // Back to the start and off in another direction: the example's later step is dropped.
    copy = await guest.head(copy.id, copy.rev, 0);
    copy = await guest.actions(copy.id, copy.rev, [{ type: 'set_limit', limit: 3 }]);
    return { dataset, chart, copy };
  }

  it('brings everything over beside what the account has, once, and then clears the browser', async () => {
    const user = await signUp(t.app, 'mover@example.com');
    const before = await newViz(user);
    const { dataset, chart, copy } = await work();
    expect(await guestWork()).toBe(3);
    become(user);
    const [moved, again] = await Promise.all([moveGuestWork(user.id), moveGuestWork(user.id)]);
    expect(again).toBe(moved);
    expect(moved).toMatchObject({ charts: 2, datasets: 1, left: 0, problem: null });
    expect(await guestWork()).toBe(0);
    expect((await own(user)).map((v: { name: string }) => v.name).sort()).toEqual(['Bar chart of Sales', 'Mine', 'Sales by region']);
    expect(await uploads(user)).toMatchObject([{ name: 'my sales', rowCount: 8 }]);
    expect((await user.get(`/api/visualizations/${before.id}`)).body.visualization.rev).toBe(before.rev);

    const mine = (await user.get(`/api/visualizations/${moved.ids[chart.id]}`)).body.visualization;
    expect(mine).toMatchObject({ head: 0, datasetId: moved.ids[dataset.id], stepCount: 2 });
    expect(mine.steps.map((s: { state: unknown }) => s.state)).toEqual(chart.steps.map((s) => s.state));
    const example = (await user.get(`/api/visualizations/${moved.ids[copy.id]}`)).body.visualization;
    expect(example.steps.map((s: { summary: string }) => s.summary)).toEqual(copy.steps.map((s) => s.summary));
    expect(example.chat.map((m: { content: string }) => m.content)).toEqual(copy.chat.map((m) => m.content));
    expect(example.chat.map((m: { stepsDiscarded: boolean }) => m.stepsDiscarded)).toEqual(copy.chat.map((m) => m.stepsDiscarded));
  });

  it('keeps the local copy until the server has it, and doesn’t save twice after a lost answer', async () => {
    const user = await signUp(t.app, 'flaky@example.com');
    await work();
    become(user);
    const real = api.importViz;
    const save = vi.spyOn(api, 'importViz');
    // The server saves the first chart, but the answer never arrives. The second request never gets there.
    save.mockImplementationOnce(async (b) => { await real(b); throw new Error('lost'); });
    save.mockImplementationOnce(async () => { throw new Error('offline'); });
    expect(await moveGuestWork(user.id)).toMatchObject({ charts: 0, datasets: 1, left: 3, problem: 'lost' });
    expect(await guestWork()).toBe(3);
    expect(await own(user)).toHaveLength(1);
    save.mockRestore();
    expect(await moveGuestWork(user.id)).toMatchObject({ charts: 2, datasets: 1, left: 0 });
    expect(await own(user)).toHaveLength(2);
    expect(await uploads(user)).toHaveLength(1);
  });

  it('never sends one account’s leftovers to another', async () => {
    const first = await signUp(t.app, 'first@example.com');
    const second = await signUp(t.app, 'second@example.com');
    await work();
    become(first);
    const down = vi.spyOn(api, 'upload').mockRejectedValue(new Error('offline'));
    const save = vi.spyOn(api, 'importViz').mockRejectedValue(new Error('offline'));
    await moveGuestWork(first.id);
    down.mockRestore();
    save.mockRestore();
    become(second);
    // Nothing was saved, not even the chart that was never sent: it is all the first account's to finish.
    expect(await moveGuestWork(second.id)).toMatchObject({ charts: 0, datasets: 0, left: 0 });
    expect(await own(second)).toHaveLength(0);
    expect(await uploads(second)).toHaveLength(0);
    become(first);
    expect(await moveGuestWork(first.id)).toMatchObject({ charts: 2, datasets: 1, left: 0 });
  });

  it('adds nothing for a browser with no work', async () => {
    const user = await signUp(t.app, 'empty@example.com');
    become(user);
    expect(await moveGuestWork(user.id)).toMatchObject({ charts: 0, datasets: 0, left: 0 });
  });

  it('works out the states itself, and refuses what can’t be done', async () => {
    const user = await signUp(t.app, 'forger@example.com');
    const body = {
      clientId: 'c1', datasetId: 'ds-sales', name: 'x', chartType: 'bar', head: 1, exampleId: null, keepChat: false, keptSteps: 0,
      steps: [{ by: 'user', actions: [{ type: 'group_by', column: 'nope' }] }],
    };
    expect((await user.post('/api/visualizations/import', body)).status).toBe(400);
    expect(await own(user)).toHaveLength(0);
    const other = await signUp(t.app, 'victim@example.com');
    const data = (await other.upload('secret.csv', SALES)).body.dataset;
    expect((await user.post('/api/visualizations/import', { ...body, clientId: 'c2', datasetId: data.id, steps: [], head: 0 })).status).toBe(404);
  });
});

describe('signing up with an address that has an account', () => {
  it('says to sign in, and is still rate limited', async () => {
    const limited = await setup();
    await signUp(limited.app, 'taken@example.com');
    const again = () => visitor(limited.app).post('/api/auth/signup', { email: 'Taken@example.com', password: PASSWORD, name: 'T' });
    const res = await again();
    expect(res.status).toBe(409);
    expect(res.body.error).toEqual({ code: 'email_taken', message: 'You already have an account with that email. Please sign in.' });
    let last = res;
    for (let i = 0; i < 20; i++) last = await again();
    expect(last.status).toBe(429);
    await limited.db.close();
  });
});
