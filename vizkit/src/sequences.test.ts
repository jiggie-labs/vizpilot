import { describe, expect, it } from 'vitest';
import { load } from './fixtures';
import {
  applyActions, computeView, defaultState, describeView, gapText, recommendCharts, validateState,
  type EmptyView, type SequenceNode, type SequencesView, type VizAction,
} from './index';
import { MAX_SEQUENCE_NODES } from './sequences';

/** One row for each event: [case, event, time]. */
const log = (...events: [string, string, string][]) => load(events.map(([id, what, at]) => ({ 'Case ID': id, Event: what, Time: at })));
const day = (n: number) => `2025-01-${String(n).padStart(2, '0')}`;

function draw(data: ReturnType<typeof load>, actions: VizAction[] = []) {
  const { state } = applyActions(defaultState('lifeflow', data.profile), actions, data.profile);
  return { state, view: computeView(state, data.rows, data.profile) as SequencesView };
}
const option = (key: string, value: string | number): VizAction => ({ type: 'set_option', key, value });
const child = (node: SequenceNode, ...path: string[]) => path.reduce((n, e) => n.children.find((c) => c.event === e)!, node);

/** At every node: the cases that end there, go on to a drawn event, or go on to one that isn't, are all of its cases. */
function addsUp(node: SequenceNode): void {
  expect(node.ends + node.more + node.children.reduce((a, c) => a + c.cases, 0), node.event).toBe(node.cases);
  expect(node.more).toBeGreaterThanOrEqual(0);
  node.children.forEach(addsUp);
}
const size = (node: SequenceNode): number => node.children.reduce((a, c) => a + 1 + size(c), 0);

const small = log(
  ['a', 'Open', day(1)], ['a', 'Reply', day(2)], ['a', 'Close', day(5)],
  ['b', 'Open', day(3)], ['b', 'Reply', day(6)], ['b', 'Close', day(7)],
  ['c', 'Open', day(2)], ['c', 'Reply', day(12)],
  ['d', 'Open', day(4)],
  ['e', 'Call', day(8)], ['e', 'Close', day(9)],
);

describe('lifeflow', () => {
  it('starts with the case, event and time columns, and is suggested for them', () => {
    expect(defaultState('lifeflow', small.profile).encoding).toEqual({ case: 'Case ID', event: 'Event', time: 'Time' });
  });

  it('merges cases with the same events so far, with their count, ends and typical gap', () => {
    const { view } = draw(small);
    expect(view).toMatchObject({ kind: 'sequences', clock: true, typical: 'median', events: ['Open', 'Close', 'Reply', 'Call'] });
    expect(view.root).toMatchObject({ cases: 5, ends: 0, more: 0, gap: null });
    expect(view.root.children.map((c) => [c.event, c.cases, c.gap])).toEqual([['Open', 4, null], ['Call', 1, null]]);
    const reply = child(view.root, 'Open', 'Reply');
    // Gaps of 1, 3 and 10 days.
    expect(reply).toMatchObject({ cases: 3, ends: 1, gap: 3 * 86_400_000 });
    expect(child(view.root, 'Open')).toMatchObject({ ends: 1 });
    expect(child(draw(small, [option('gap', 'mean')]).view.root, 'Open', 'Reply').gap).toBeCloseTo((14 / 3) * 86_400_000);
    addsUp(view.root);
  });

  it('keeps the time of day, and puts events at the same time in the order of their names', () => {
    const data = log(['a', 'Zed', '2025-01-01 09:00'], ['a', 'Amy', '2025-01-01 09:00'], ['a', 'Last', '2025-01-01 09:30'], ['b', 'Amy', '1/1/2025 9:00 AM'], ['b', 'Zed', '1/1/2025 2:00 PM']);
    const rows = [...data.rows].reverse();
    const { state, view } = draw(data);
    expect(computeView(state, rows, data.profile)).toEqual(view);
    const zed = child(view.root, 'Amy', 'Zed');
    expect(zed.cases).toBe(2);
    expect(zed.gap).toBe(2.5 * 3_600_000);
    expect(child(view.root, 'Amy', 'Zed', 'Last').gap).toBe(30 * 60_000);
  });

  it('takes a number as the time', () => {
    const data = load([{ id: 'a', what: 'x', step: 1 }, { id: 'a', what: 'y', step: 10 }, { id: 'b', what: 'x', step: 2 }, { id: 'b', what: 'y', step: 5 }]);
    const { view } = draw(data);
    expect(view.clock).toBe(false);
    expect(child(view.root, 'x', 'y').gap).toBe(6);
  });

  it('leaves out rows with no case, event or time, and says how many', () => {
    const { view } = draw(log(['a', 'Open', day(1)], ['', 'Open', day(1)], ['b', '', day(1)], ['b', 'Open', ''], ['c', 'Open', day(2)]));
    expect(view.root.cases).toBe(2);
    expect(view.labels.subtitle).toContain('3 rows without a case, event or time left out');
    const none = draw(log(['a', 'Open', ''], ['a', '', day(1)], ['', 'Shut', day(2)])).view as unknown as EmptyView;
    expect(none.message).toMatch(/^No rows have Case ID and Event and Time filled in together/);
  });

  it('draws cases of one event', () => {
    const { view } = draw(log(['a', 'Open', day(1)], ['b', 'Open', day(2)], ['c', 'Shut', day(2)]));
    expect(view.root.children.map((c) => [c.event, c.cases, c.ends, c.children.length])).toEqual([['Open', 2, 2, 0], ['Shut', 1, 1, 0]]);
  });

  it('counts what the limits on events and branches cut, and loses no case', () => {
    const branches = draw(small, [option('branches', 2)]).view;
    expect(branches.root.more).toBe(0);
    const wide = draw(log(...['q', 'r', 's', 't'].flatMap((e, i): [string, string, string][] => [[`c${i}`, e, day(1)], [`c${i}`, 'z', day(2)]])), [option('branches', 2)]).view;
    expect(wide.root).toMatchObject({ cases: 4, more: 2 });
    const short = draw(small, [option('events', 1)]).view;
    expect(child(short.root, 'Open')).toMatchObject({ cases: 4, ends: 1, more: 3, children: [] });
    for (const view of [branches, wide, short]) addsUp(view.root);
  });

  it('stays bounded and quick with 50,000 rows and long sequences', () => {
    // A fixed scramble: 500 cases of 100 events each.
    let seed = 7;
    const next = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    const data = load(Array.from({ length: 50_000 }, (_, i) => ({ 'Case ID': `c${i % 500}`, Event: `e${next(20)}`, Time: day(1 + (i % 28)) })));
    const { state } = applyActions(defaultState('lifeflow', data.profile), [option('events', 30), option('branches', 20)], data.profile);
    const start = performance.now();
    const view = computeView(state, data.rows, data.profile) as SequencesView;
    expect(performance.now() - start).toBeLessThan(2000);
    expect(size(view.root)).toBe(MAX_SEQUENCE_NODES);
    addsUp(view.root);
    expect(JSON.stringify(view).length).toBeLessThan(100_000);
    expect(JSON.stringify(view)).not.toMatch(/c499|Case ID":/);
    expect(describeView(state, view, data.profile).length).toBeLessThan(2500);
  });

  it('filters events out of the sequences', () => {
    const { view } = draw(small, [{ type: 'add_filter', filter: { column: 'Event', op: 'not_in', value: ['Reply'] } }]);
    expect(child(view.root, 'Open', 'Close').cases).toBe(2);
  });

  it('describes the paths without naming a case', () => {
    const data = log(['ticket-9', 'Open', day(1)], ['ticket-9', 'Close', day(3)], ['ticket-8', 'Open', day(1)], ['ticket-8', 'Close', day(5)]);
    const { state, view } = draw(data);
    const text = describeView(state, view, data.profile);
    expect(text).toContain('2 cases. First events: Open 100%.');
    expect(text).toContain('- Open > Close: 2 (100%)');
    expect(text).toContain('3 days');
    expect(text + JSON.stringify(view)).not.toContain('ticket-');
  });

  it('keeps its columns going to other charts and back, and says it can’t be grouped', () => {
    const { state } = draw(small);
    const bar = applyActions(state, [{ type: 'set_chart_type', chartType: 'bar' }], small.profile).state;
    expect(bar.encoding.x).toBe('Event');
    const back = applyActions(bar, [{ type: 'set_chart_type', chartType: 'life flow' }], small.profile).state;
    expect(back.encoding).toEqual(state.encoding);
    expect(validateState(back, small.profile)).toBeNull();
    expect(() => applyActions(state, [{ type: 'group_by', column: 'Event' }], small.profile)).toThrow(/can't be split/);
  });

  it('is only suggested for data that looks like events', () => {
    const score = (data: ReturnType<typeof load>) => recommendCharts(data.profile).find((r) => r.chartType === 'lifeflow')!.score;
    const events = load(Array.from({ length: 60 }, (_, i) => ({ 'Ticket ID': `t${i % 15}`, Event: ['Open', 'Reply', 'Close'][i % 3], Date: day(1 + (i % 28)) })));
    expect(score(events)).toBeGreaterThan(0.9);
    // Repeated values, few values and a date, but nothing says the first are cases.
    expect(score(load(Array.from({ length: 60 }, (_, i) => ({ City: `c${i % 15}`, Weather: ['sun', 'rain'][i % 2], Date: day(1 + (i % 28)) }))))).toBe(0);
    // Every ticket only once.
    expect(score(load(Array.from({ length: 60 }, (_, i) => ({ 'Ticket ID': `t${i}`, Event: 'Open', Date: day(1 + (i % 28)) }))))).toBe(0);
  });

  it('words gaps at their own scale', () => {
    expect([0, 45_000, 30 * 60_000, 5 * 3_600_000, 3.5 * 86_400_000, 200 * 86_400_000].map((g) => gapText(g, true))).toEqual(['no time', '45 s', '30 min', '5 h', '3.5 days', '6.6 months']);
    expect(gapText(1234, false)).toBe('1,234');
  });
});
