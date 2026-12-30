import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { newViz, setup, signUp, visitor, type Client } from './helpers';

let t: Awaited<ReturnType<typeof setup>>;
let ann: Client;
let bob: Client;
beforeAll(async () => {
  t = await setup();
  ann = await signUp(t.app, 'ann@example.com');
  bob = await signUp(t.app, 'bob@example.com');
});
afterAll(() => t.db.close());

const path = (viz: any) => `/api/visualizations/${viz.id}`;
const publish = async (viz: any, user = ann) => (await user.post(`${path(viz)}/publish`, { rev: viz.rev })).body.visualization;
const act = async (viz: any, ...actions: object[]) => (await ann.post(`${path(viz)}/actions`, { rev: viz.rev, actions })).body.visualization;
const open = (slug: string) => visitor(t.app).get(`/api/public/${slug}`);

describe('publishing', () => {
  it('is private until published, and only the owner can publish or unpublish', async () => {
    const viz = await newViz(ann);
    expect(viz).toMatchObject({ published: false, publication: null });
    expect((await visitor(t.app).get(path(viz))).status).toBe(401);
    expect((await bob.get(path(viz))).status).toBe(404);
    expect((await open(viz.id)).status).toBe(404);
    expect((await visitor(t.app).post(`${path(viz)}/publish`, { rev: viz.rev })).status).toBe(401);
    expect((await bob.post(`${path(viz)}/publish`, { rev: viz.rev })).status).toBe(404);
    expect((await ann.post('/api/visualizations/ex-sales/publish', { rev: 1 })).status).toBe(403);

    const live = await publish(viz);
    expect(live).toMatchObject({ published: true, publication: { current: true } });
    expect(live.publication.slug).toMatch(/^[\w-]{22}$/);
    expect((await open(live.publication.slug)).status).toBe(200);
    expect((await bob.delete(`${path(viz)}/publish`)).status).toBe(404);
    // Publishing the page opens nothing else.
    expect((await bob.get(path(viz))).status).toBe(404);
    expect((await open(live.publication.slug)).status).toBe(200);
  });

  it('stops working at once when unpublished or deleted, and never comes back at the old address', async () => {
    let viz = await publish(await newViz(ann));
    const old = viz.publication.slug;
    viz = (await ann.delete(`${path(viz)}/publish`)).body.visualization;
    expect(viz).toMatchObject({ published: false, publication: null });
    expect((await open(old)).status).toBe(404);
    viz = await publish(viz);
    expect(viz.publication.slug).not.toBe(old);
    expect((await open(old)).status).toBe(404);
    await ann.delete(path(viz));
    expect((await open(viz.publication.slug)).status).toBe(404);
  });

  it('keeps the published version until it is updated, at the same address', async () => {
    let viz = await publish(await newViz(ann));
    const { slug } = viz.publication;
    const before = (await open(slug)).body.chart;
    viz = await act(viz, { type: 'set_chart_type', chartType: 'pie' });
    expect(viz.publication).toMatchObject({ slug, current: false });
    expect((await open(slug)).body.chart).toEqual(before);
    viz = await publish(viz);
    expect(viz.publication).toMatchObject({ slug, current: true });
    expect((await open(slug)).body.chart.state.chartType).toBe('pie');
    viz = (await ann.patch(path(viz), { name: 'New name' })).body.visualization;
    expect(viz.publication.current).toBe(false);
  });

  it('publishes event sequences with no case ids or rows', async () => {
    const lines = ['ticket,event,time', 'ZZ-901,Opened,2025-03-01 09:15', 'ZZ-901,Solved,2025-03-02 10:45', 'ZZ-902,Opened,2025-03-03 08:05', 'ZZ-902,Solved,2025-03-03 17:35'];
    const { dataset } = (await ann.upload('events.csv', lines.join('\n'))).body;
    let viz = (await ann.post('/api/visualizations', { datasetId: dataset.id, chartType: 'lifeflow' })).body.visualization;
    viz = await publish(viz);
    const res = await open(viz.publication.slug);
    expect(res.body.chart.view).toMatchObject({ kind: 'sequences', events: ['Opened', 'Solved'], root: { cases: 2 } });
    for (const private_ of ['ZZ-90', '2025-03-01', '09:15', '17:35']) expect(res.text).not.toContain(private_);
  });

  it('sends no chat, history, filtered-out values or unused columns', async () => {
    let viz = await newViz(ann);
    viz = await act(viz, { type: 'set_encoding', role: 'x', column: 'product' }, { type: 'add_filter', filter: { column: 'product', op: 'in', value: ['Apples', 'Pears'] } });
    viz = (await ann.post(`${path(viz)}/chat`, { rev: viz.rev, message: 'a secret question' })).body.visualization;
    viz = await publish(viz);
    const res = await open(viz.publication.slug);
    const { chart } = res.body;
    expect(Object.keys(chart).sort()).toEqual(['name', 'profile', 'publishedAt', 'source', 'state', 'view']);
    expect(chart.view.x.sort()).toEqual(['Apples', 'Pears']);
    expect(chart.state.filters).toEqual([]);
    expect(chart.profile.columns.map((c: any) => c.name)).not.toContain('region');
    for (const word of ['Plums', 'secret', 'North', 'ann@example.com', viz.id]) expect(res.text).not.toContain(word);
  });

  it('credits a sample but never names an upload', async () => {
    const sample = await publish(await newViz(ann));
    expect((await open(sample.publication.slug)).body.chart.source).toEqual({ name: 'Sales', credit: 'us · CC0' });
    const { dataset } = (await ann.upload('acme-payroll.csv', 'team,pay\nA,1\nB,2\nA,3\n')).body;
    const viz = (await ann.post('/api/visualizations', { datasetId: dataset.id, chartType: 'bar', name: 'Mine' })).body.visualization;
    const res = await open((await publish(viz)).publication.slug);
    expect(res.body.chart.source).toBeNull();
    expect(res.text).not.toContain('payroll');
  });

  it('refuses a stale or empty chart, and a copy starts private', async () => {
    let viz = await newViz(ann);
    const stale = await ann.post(`${path(viz)}/publish`, { rev: viz.rev - 1 });
    expect(stale.status).toBe(409);
    expect(stale.body.visualization.publication).toBeNull();
    viz = await publish(viz);
    expect((await ann.post(`${path(viz)}/copy`)).body.visualization).toMatchObject({ published: false, publication: null });
    const tree = await newViz(ann, 'treelike');
    const empty = await act(tree, { type: 'set_levels', columns: [] });
    expect((await ann.post(`${path(empty)}/publish`, { rev: empty.rev })).status).toBe(400);
  });
});
