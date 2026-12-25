import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createDb } from '../server/db';
import { migrate } from '../server/db/migrate';
import { seed } from '../server/seed';
import { newViz, SALES, setup, signUp, type Client } from './helpers';

let t: Awaited<ReturnType<typeof setup>>;
let ann: Client;
let bob: Client;
beforeAll(async () => {
  t = await setup({ config: { maxRows: 20, maxColumns: 5 } });
  ann = await signUp(t.app, 'ann@example.com');
  bob = await signUp(t.app, 'bob@example.com');
});
afterAll(() => t.db.close());

describe('uploads', () => {
  it('reads CSV with repeated and untidy headers', async () => {
    const res = await ann.upload('my data.csv', ' a ,a,,n\nx,y,z,1\nq,r,s,2\n');
    expect(res.status).toBe(200);
    expect(res.body.dataset).toMatchObject({ name: 'my data', rowCount: 2, columnCount: 4, shared: false });
    expect(res.body.dataset.profile.columns.map((c: any) => c.name)).toEqual(['a', 'a 2', 'Column 3', 'n']);
    const rows = await ann.get(`/api/datasets/${res.body.dataset.id}/rows`);
    expect(rows.body.rows[0]).toEqual({ a: 'x', 'a 2': 'y', 'Column 3': 'z', n: 1 });
    expect(rows.headers['cache-control']).toContain('private');
    const detail = await ann.get(`/api/datasets/${res.body.dataset.id}`);
    expect(detail.body.recommendations.length).toBeGreaterThan(0);
  });

  it('reads TSV and JSON', async () => {
    const tsv = await ann.upload('t.tsv', 'city\tpeople\nOslo\t700\n', { name: 'Cities' });
    expect(tsv.body.dataset).toMatchObject({ name: 'Cities', columnCount: 2 });
    const json = await ann.upload('j.json', JSON.stringify([{ a: 1, b: 'x' }, { a: 2, c: true }]));
    expect(json.body.dataset).toMatchObject({ rowCount: 2, columnCount: 3 });
    const rows = await ann.get(`/api/datasets/${json.body.dataset.id}/rows`);
    expect(rows.body.rows[1]).toMatchObject({ a: 2, b: null });
  });

  it('refuses what it cannot take, and what is over the limits', async () => {
    const upload = async (name: string, data: string | Buffer) => (await ann.upload(name, data)).status;
    expect(await upload('a.xlsx', 'nope')).toBe(400);
    expect(await upload('a.json', '{"a":1}')).toBe(400);
    expect(await upload('a.json', '[{"a":{"b":1}}]')).toBe(400);
    expect(await upload('a.csv', 'only,a,header\n')).toBe(400);
    expect(await upload('a.csv', `n\n${'1\n'.repeat(21)}`)).toBe(413);
    expect(await upload('a.csv', 'a,b,c,d,e,f\n1,2,3,4,5,6\n')).toBe(413);
    expect(await upload('a.csv', Buffer.alloc(10 * 1024 * 1024 + 1, 'a'))).toBe(413);
    const res = await ann.upload('a.csv', `n\n${'1\n'.repeat(21)}`);
    expect(res.body.error.message).toBe('The file has more than 20 rows. The limit is 20.');
  });

  it('will not delete a dataset in use, or a sample', async () => {
    const made = await ann.upload('s.csv', SALES);
    const viz = await ann.post('/api/visualizations', { datasetId: made.body.dataset.id });
    expect(viz.status).toBe(200);
    expect((await ann.delete(`/api/datasets/${made.body.dataset.id}`)).status).toBe(409);
    await ann.delete(`/api/visualizations/${viz.body.visualization.id}`);
    expect((await ann.delete(`/api/datasets/${made.body.dataset.id}`)).body).toEqual({ ok: true });
    expect((await ann.delete('/api/datasets/ds-sales')).status).toBe(403);
  });
});

describe('ownership', () => {
  it('keeps one user out of another user’s things', async () => {
    const data = (await ann.upload('s.csv', SALES)).body.dataset;
    const viz = await newViz(ann);
    const v = `/api/visualizations/${viz.id}`;
    for (const res of [
      await bob.get(`/api/datasets/${data.id}`),
      await bob.get(`/api/datasets/${data.id}/rows`),
      await bob.delete(`/api/datasets/${data.id}`),
      await bob.post('/api/visualizations', { datasetId: data.id }),
      await bob.get(v),
      await bob.get(`${v}/events`),
      await bob.patch(v, { name: 'mine now' }),
      await bob.delete(v),
      await bob.post(`${v}/copy`),
      await bob.post(`${v}/actions`, { rev: viz.rev, actions: [{ type: 'group_by', column: 'product' }] }),
      await bob.post(`${v}/head`, { rev: viz.rev, head: 0 }),
      await bob.post(`${v}/chat`, { rev: viz.rev, message: 'hi' }),
      await bob.delete(`${v}/chat`),
    ]) expect(res.status).toBe(404);
    expect((await bob.get('/api/datasets')).body.datasets.map((d: any) => d.id)).toEqual(['ds-sales']);
    expect((await bob.get('/api/visualizations')).body.visualizations.map((x: any) => x.id)).toEqual(['ex-sales']);
    expect((await ann.get(v)).body.visualization.name).toBe(viz.name);
  });
});

describe('examples', () => {
  it('are seeded with their history and chat, skipping what fails', async () => {
    const res = await ann.get('/api/visualizations/ex-sales');
    const viz = res.body.visualization;
    expect(viz).toMatchObject({ example: true, stepCount: 2, head: 1, chartType: 'grouped_bar' });
    expect(viz.steps.map((s: any) => [s.by, s.index])).toEqual([['user', 0], ['agent', 1]]);
    expect(viz.chat.map((m: any) => [m.role, m.steps])).toEqual([['user', []], ['assistant', [1]], ['user', []], ['assistant', []]]);
  });

  it('are read-only, and can be copied', async () => {
    const v = '/api/visualizations/ex-sales';
    const { rev } = (await ann.get(v)).body.visualization;
    for (const res of [
      await ann.post(`${v}/actions`, { rev, actions: [{ type: 'clear_filters' }] }),
      await ann.post(`${v}/head`, { rev, head: 0 }),
      await ann.post(`${v}/chat`, { rev, message: 'undo' }),
      await ann.patch(v, { name: 'x' }),
      await ann.delete(v),
      await ann.delete(`${v}/chat`),
    ]) {
      expect(res.status).toBe(403);
      expect(res.body.error.message).toContain('Copy it first');
    }
    const copy = (await ann.post(`${v}/copy`)).body.visualization;
    expect(copy).toMatchObject({ example: false, stepCount: 2, head: 1 });
    expect(copy.id).not.toBe('ex-sales');
    expect(copy.chat.map((m: any) => m.content)).toEqual(['group by product', 'Grouped.', 'what is this?', 'Sales.']);
  });

  it('loads the shipped data files without complaint', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const db = await createDb();
    await migrate(db);
    await seed(db);
    await seed(db);
    expect(warn.mock.calls).toEqual([]);
    const [counts] = await db.query('SELECT (SELECT count(*) FROM datasets) AS d, (SELECT count(*) FROM visualizations) AS v');
    expect(Number(counts!.d)).toBeGreaterThan(0);
    expect(Number(counts!.v)).toBeGreaterThan(0);
    warn.mockRestore();
    await db.close();
  });
});
