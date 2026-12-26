/** What one request can ask of the server stays bounded, however long a list it brings. */
import request from 'supertest';
import { afterEach, describe, expect, it } from 'vitest';
import { applyAction, applyActions, computeView, defaultState, prepareDataset } from 'vizkit';
import type { Filter, VizAction, VizState } from 'vizkit';
import { newViz, setup, signUp, type Client } from './helpers';

let t: Awaited<ReturnType<typeof setup>> | undefined;
afterEach(async () => {
  await t?.db.close();
  t = undefined;
});

const day = (n: number) => new Date(Date.UTC(2000, 0, 1) + n * 86_400_000).toISOString().slice(0, 10);
const { rows, profile } = prepareDataset(Array.from({ length: 49_000 }, (_, i) => ({ when: day(i % 3000), name: `n${i % 40}`, size: String(i) })), ['when', 'name', 'size']);
const start = defaultState('bar', profile);
const notSize = (i: number): Filter => ({ column: 'size', op: 'neq', value: -1 - i });
const add = (filter: Filter): VizAction => ({ type: 'add_filter', filter });

describe('filters', () => {
  // Counted, not timed: how long it takes depends on what else the machine is doing.
  it('that leave nothing are explained without going through the rows once for each filter', () => {
    // As a chart saved before there was a limit can be.
    const state: VizState = { ...start, filters: [...Array.from({ length: 200 }, (_, i) => notSize(i)), { column: 'size', op: 'gt', value: 1e9 }] };
    let reads = 0;
    const counted = rows.slice(0, 1000).map((row) => Object.defineProperty({ ...row }, 'size', { get: () => (reads++, row.size) }));
    const view = computeView(state, counted, profile);
    expect(view).toMatchObject({ kind: 'empty', message: expect.stringContaining('No rows match the filter "size above 1000000000"') });
    // Each row is tried against each filter to find that none is left, and again to find which one did it. Before the fix it
    // was about a hundred times each filter.
    const once = counted.length * state.filters.length;
    expect(reads).toBeGreaterThanOrEqual(once);
    expect(reads).toBeLessThanOrEqual(3 * once);
  });

  it('are limited in number, and a chart already past the limit can still be made smaller', () => {
    let state = start;
    for (let i = 0; i < 50; i++) state = applyAction(state, add(notSize(i)), profile).state;
    expect(() => applyAction(state, add(notSize(50)), profile)).toThrow('at most 50 filters');
    const over: VizState = { ...start, filters: Array.from({ length: 80 }, (_, i) => notSize(i)) };
    expect(computeView(over, rows, profile).kind).toBe('series');
    expect(() => applyAction(over, add(notSize(90)), profile)).toThrow('at most 50 filters');
    // One that takes another's place doesn't make it any longer.
    const ranged: VizState = { ...over, filters: [...over.filters, { column: 'size', op: 'gt', value: 1 }] };
    expect(applyAction(ranged, add({ column: 'size', op: 'gt', value: 2 }), profile).state.filters).toHaveLength(81);
    expect(applyAction(over, { type: 'remove_filter', column: 'size' }, profile).state.filters).toHaveLength(0);
    expect(applyAction(over, { type: 'clear_filters' }, profile).state.filters).toHaveLength(0);
  });

  it('have limited lists of values, and limited text', () => {
    const dates = (n: number) => Array.from({ length: n }, (_, i) => day(i));
    expect(() => applyAction(start, add({ column: 'when', op: 'in', value: dates(501) }), profile)).toThrow('at most 500 values');
    expect(() => applyAction(start, add({ column: 'when', op: 'in', value: dates(450) }), profile)).toThrow('more filtering than one chart can hold');
    expect(() => applyActions(start, [add({ column: 'name', op: 'contains', value: 'x'.repeat(9000) })], profile)).toThrow('too much to change at once');
    expect(() => applyActions(start, [{ type: 'toggle_node', path: 'x'.repeat(9000) }], profile)).toThrow('too much to change at once');
    const tree = defaultState('treelike', profile);
    expect(() => applyAction(tree, { type: 'toggle_node', path: 'x'.repeat(6000) }, profile)).toThrow('Too many nodes are folded');
  });

  it('look for short text only, and a chart saved with longer text still opens and can be put right', () => {
    const contains = (value: string) => add({ column: 'name', op: 'contains', value });
    expect(applyAction(start, contains('n'.repeat(200)), profile).state.filters).toHaveLength(1);
    expect(() => applyAction(start, contains('n'.repeat(201)), profile)).toThrow('at most 200 characters');
    expect(() => applyAction(start, add({ column: 'name', op: 'contains', value: ['n'.repeat(201)] }), profile)).toThrow('at most 200 characters');
    const long = Array.from({ length: 2000 }, () => ({ name: `${'a'.repeat(5000)}` }));
    const big = prepareDataset(long, ['name']);
    const saved: VizState = { ...defaultState('bar', big.profile), filters: [{ column: 'name', op: 'contains', value: `${'a'.repeat(2400)}b${'a'.repeat(2400)}` }] };
    const started = Date.now();
    expect(computeView(saved, big.rows, big.profile)).toMatchObject({ kind: 'empty', message: expect.stringContaining('at most 200 characters') });
    expect(Date.now() - started).toBeLessThan(1000);
    expect(applyAction(saved, { type: 'remove_filter', column: 'name' }, big.profile).state.filters).toHaveLength(0);
  });

  it('on dates match as before, a whole year or month or day', () => {
    const count = (value: string[], op: 'in' | 'not_in' = 'in') => {
      // Every mark, not the first few.
      const state = { ...applyAction(start, add({ column: 'when', op, value }), profile).state, limit: null };
      const view = computeView(state, rows, profile);
      return view.kind === 'series' ? view.points.reduce((a, p) => a + p.rows, 0) : 0;
    };
    const matching = (prefixes: string[]) => rows.filter((r) => prefixes.some((p) => String(r.when).startsWith(p))).length;
    for (const list of [['2001'], ['2001-03'], ['2001-03-04'], ['2002', '2001-03', '2000-01-01']]) {
      expect(count(list)).toBe(matching(list));
      expect(count(list, 'not_in')).toBe(rows.length - matching(list));
    }
  });
});

describe('every way of changing a chart has the same limits', () => {
  const many = Array.from({ length: 51 }, (_, i) => add({ column: 'units', op: 'neq', value: 1000 + i }));
  const steps = (actions: VizAction[]) => Array.from({ length: Math.ceil(actions.length / 20) }, (_, i) => ({ by: 'user' as const, actions: actions.slice(i * 20, i * 20 + 20) }));
  const chart = (s: object[]) => ({ datasetId: 'ds-sales', name: 'M', chartType: 'bar', head: s.length, steps: s });
  const act = async (user: Client, id: string, actions: VizAction[]) => {
    const now = (await user.get(`/api/visualizations/${id}`)).body.visualization;
    return user.post(`/api/visualizations/${id}/actions`, { rev: now.rev, actions });
  };

  it('by clicking, by import and by a guest’s chart', async () => {
    t = await setup();
    const ann = await signUp(t.app, 'ann@example.com');
    const viz = await newViz(ann);
    await act(ann, viz.id, many.slice(0, 20));
    await act(ann, viz.id, many.slice(20, 40));
    expect((await act(ann, viz.id, many.slice(40))).body.error.message).toContain('at most 50 filters');
    const imported = await ann.post('/api/visualizations/import', { clientId: 'c', ...chart(steps(many)) });
    expect(imported.status).toBe(400);
    expect(imported.body.error.message).toContain('at most 50 filters');
    const guest = await request(t.app).post('/api/guest/chat').set('X-Requested-With', 'vizpilot')
      .field('message', 'hello').field('chart', JSON.stringify(chart(steps(many))));
    expect(guest.body.error.message).toContain('at most 50 filters');
  });

  it('limits the text of “contains” in an import and in a guest’s chart', async () => {
    t = await setup();
    const ann = await signUp(t.app, 'ann@example.com');
    const long = chart(steps([add({ column: 'product', op: 'contains', value: 'a'.repeat(201) })]));
    expect((await ann.post('/api/visualizations/import', { clientId: 'c', ...long })).body.error.message).toContain('at most 200 characters');
    const guest = await request(t.app).post('/api/guest/chat').set('X-Requested-With', 'vizpilot').field('message', 'hello').field('chart', JSON.stringify(long));
    expect(guest.body.error.message).toContain('at most 200 characters');
  });

  it('keeps at most 500 steps, and lets a full chart carry on from an earlier one', async () => {
    t = await setup();
    const ann = await signUp(t.app, 'ann@example.com');
    const quiet = Array.from({ length: 500 }, () => ({ by: 'user', actions: [{ type: 'clear_filters' }] }));
    const tooLong = await ann.post('/api/visualizations/import', { clientId: 'a', ...chart([...quiet, quiet[0]!]) });
    expect(tooLong.status).toBe(400);
    const full = (await ann.post('/api/visualizations/import', { clientId: 'b', ...chart(quiet) })).body.visualization;
    expect(full.steps).toHaveLength(501);
    expect(full.steps.map((s: { index: number }) => s.index)).toEqual(Array.from({ length: 501 }, (_, i) => i));
    expect((await act(ann, full.id, [{ type: 'clear_filters' }])).body.error.message).toContain('500 steps');
    const back = (await ann.post(`/api/visualizations/${full.id}/head`, { rev: full.rev, head: 10 })).body.visualization;
    expect((await ann.post(`/api/visualizations/${full.id}/actions`, { rev: back.rev, actions: [{ type: 'clear_filters' }] })).status).toBe(200);
  });

  it('filters on a value named hundreds of times in one message', async () => {
    t = await setup();
    const ann = await signUp(t.app, 'ann@example.com');
    const viz = await newViz(ann);
    const res = await ann.post(`/api/visualizations/${viz.id}/chat`, { rev: viz.rev, message: `only ${'pears,'.repeat(300)}plums` }).expect(200);
    expect(res.body.visualization.state.filters).toEqual([{ column: 'product', op: 'in', value: ['Pears', 'Plums'] }]);
  });
});
