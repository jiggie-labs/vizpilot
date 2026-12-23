import { describe, expect, it } from 'vitest';
import { big, countries, load, sales } from './fixtures';
import {
  applyActions, CHART_SPECS, computeView, defaultState, type BinsView, type BoxesView, type EmptyView, type HierarchyView, type PointsView, type SeriesView, type TreeNode, type VizAction, type VizState,
} from './index';

type Data = typeof countries;
/** The view of a chart type after some actions. */
function view<T>(data: Data, chartType: string, actions: VizAction[] = [], more: Partial<VizState> = {}): T {
  const { state } = applyActions({ ...defaultState(chartType, data.profile), ...more }, actions, data.profile);
  return computeView(state, data.rows, data.profile) as T;
}
const x = (column: string): VizAction => ({ type: 'set_encoding', role: 'x', column });
const y = (column: string | null): VizAction => ({ type: 'set_encoding', role: 'y', column });
const levels = (...columns: string[]): VizAction => ({ type: 'set_levels', columns });

describe('series', () => {
  it('aggregates, sorts and labels', () => {
    const v = view<SeriesView>(countries, 'bar', [x('Continent'), y('GDP'), { type: 'set_aggregate', aggregate: 'sum' }]);
    expect(v.x).toEqual(['Asia', 'Europe', 'South America', 'Africa']);
    expect(v.points[0]).toEqual({ x: 'Asia', group: '', value: 25600, rows: 3 });
    expect(v.groups).toEqual(['']);
    expect(v.labels).toEqual({ title: 'Total GDP by Continent', subtitle: '', x: 'Continent', y: 'Sum of GDP' });
  });
  it('computes every aggregate', () => {
    const value = (aggregate: 'count' | 'sum' | 'mean' | 'median' | 'min' | 'max' | 'distinct') =>
      view<SeriesView>(countries, 'bar', [x('Continent'), y('Life Expectancy'), { type: 'set_aggregate', aggregate }]).points.find((p) => p.x === 'Europe')!.value;
    expect([value('count'), value('sum'), value('mean'), value('median'), value('min'), value('max'), value('distinct')]).toEqual([4, 330, 82.5, 83, 81, 83, 2]);
  });
  it('applies the limit and says how many are hidden', () => {
    const v = view<SeriesView>(countries, 'bar', [x('Continent'), { type: 'set_limit', limit: 2 }, { type: 'add_filter', filter: { column: 'Continent', op: 'not_in', value: ['Africa'] } }]);
    expect(v).toMatchObject({ hidden: 1, labels: { subtitle: 'Top 2 · Continent is not Africa' } });
    expect(v.x).toHaveLength(2);
  });
  it('keeps time in order whatever the label sort, unless sorting by value', () => {
    const line = view<SeriesView>(sales, 'line', [{ type: 'set_sort', by: 'label', order: 'desc' }]);
    expect(line.x[0]).toBe('2020-01-01');
    expect(line.xType).toBe('date');
    expect(view<SeriesView>(sales, 'line', [{ type: 'set_sort', by: 'value' }]).x[0]).toBe('2021-12-01');
  });
  it('orders months by the calendar', () => {
    const data = load(['March', 'January', 'April', 'January'].map((Month) => ({ Month })));
    expect(view<SeriesView>(data, 'bar', [{ type: 'set_sort', by: 'label' }]).x).toEqual(['January', 'March', 'April']);
  });
  it('turns stacks into shares of 1', () => {
    const v = view<SeriesView>(sales, 'stacked_area', [{ type: 'set_option', key: 'normalize', value: true }]);
    const first = v.points.filter((p) => p.x === '2021-12-01');
    expect(first.reduce((a, p) => a + p.value, 0)).toBeCloseTo(1);
    expect(v.labels.y).toBe('Share of sum of Revenue');
  });
  it('combines the slices past the limit instead of dropping them', () => {
    const v = view<SeriesView>(countries, 'pie', [x('Continent'), y(null), { type: 'set_limit', limit: 2 }]);
    expect(v.points.map((p) => [p.x, p.value])).toEqual([['Europe', 4], ['Asia', 3], ['Other', 3]]);
    expect(v.hidden).toBe(0);
  });
  it('caps x values at 200 and groups at 20 plus Other', () => {
    const bars = view<SeriesView>(big, 'bar', [x('Code'), { type: 'set_limit', limit: null }]);
    expect([bars.x.length, bars.hidden]).toEqual([200, 90]);
    const grouped = view<SeriesView>(big, 'grouped_bar', [x('Kind'), y(null), { type: 'group_by', column: 'Team' }]);
    expect(grouped.groups).toHaveLength(21);
    expect(grouped.groups[20]).toBe('Other');
    expect(grouped.points.reduce((a, p) => a + p.rows, 0)).toBe(6000);
  });
  it('combines long date axes instead of cutting them off', () => {
    const v = view<SeriesView>(big, 'line', [x('Day'), y(null)]);
    expect(v.x.length).toBeLessThanOrEqual(200);
    expect(v.hidden).toBe(0);
    expect(v.points.reduce((a, p) => a + p.rows, 0)).toBe(6000);
    expect(v.labels.subtitle).toBe('Day combined by month');
  });
});

describe('filters', () => {
  const years = load([2019, 2020, 2020, 2021].map((Y, i) => ({ When: `${Y}-0${i + 1}-15`, N: i })));
  const count = (op: 'gt' | 'gte' | 'lt' | 'lte' | 'eq' | 'between', value: string | string[]) =>
    view<SeriesView>(years, 'line', [y(null), { type: 'add_filter', filter: { column: 'When', op, value } }]).points.length;
  it('treats a year as the whole year', () => {
    expect([count('gt', '2020'), count('gte', '2020'), count('lt', '2020'), count('lte', '2020'), count('eq', '2020'), count('between', ['2019', '2020'])]).toEqual([1, 3, 1, 3, 2, 3]);
  });
  it('matches missing values by name', () => {
    const data = load([{ K: 'a' }, { K: '' }, { K: 'b' }]);
    expect(view<SeriesView>(data, 'bar').x).toContain('(missing)');
    expect(view<SeriesView>(data, 'bar', [{ type: 'add_filter', filter: { column: 'K', op: 'not_in', value: ['(missing)'] } }]).x).toEqual(['a', 'b']);
  });
});

describe('points', () => {
  it('gives one mark per row with a label and the correlation', () => {
    const v = view<PointsView>(countries, 'bubble', [x('GDP'), y('Life Expectancy'), { type: 'set_encoding', role: 'size', column: 'Population' }]);
    expect(v.points).toHaveLength(10);
    expect(v.points[0]).toEqual({ x: 4200, y: 84, group: 'Asia', size: 125, label: 'Japan' });
    expect(v.correlation).toBeGreaterThan(0);
  });
  it('samples evenly and the same way every time', () => {
    const a = view<PointsView>(big, 'scatter', [x('A'), y('B')]);
    expect([a.points.length, a.total]).toEqual([2000, 6000]);
    expect(a.correlation).toBeCloseTo(1, 3);
    expect(view<PointsView>(big, 'scatter', [x('A'), y('B')])).toEqual(a);
    expect(a.labels.subtitle).toMatch(/even sample of 2,000 rows out of 6,000/);
  });
  it('places strips by group index', () => {
    const v = view<PointsView>(countries, 'strip', [x('Continent'), y('Life Expectancy')]);
    expect(v.groups[0]).toBe('Europe');
    for (const p of v.points) expect(v.groups[p.x]).toBe(p.group);
    expect(v.correlation).toBeNull();
  });
});

describe('bins and boxes', () => {
  it('counts every row once in even bins', () => {
    const v = view<BinsView>(big, 'histogram', [x('A'), { type: 'set_option', key: 'bins', value: 10 }]);
    expect(v.bins).toHaveLength(10);
    expect(v.bins.reduce((a, b) => a + b.count, 0)).toBe(6000);
    expect(v.stats).toMatchObject({ min: 0, max: 999 });
  });
  it('handles one value and grouped bins', () => {
    expect(view<BinsView>(load([{ n: 5 }, { n: 5 }]), 'histogram', [], { encoding: { x: 'n' } }).bins).toEqual([{ x0: 5, x1: 6, group: '', count: 2 }]);
    const v = view<BinsView>(countries, 'histogram', [x('GDP'), { type: 'group_by', column: 'Continent' }]);
    expect(v.groups).toHaveLength(4);
    expect(v.bins.reduce((a, b) => a + b.count, 0)).toBe(10);
  });
  it('gives quartiles, whiskers and outliers, sorted by median', () => {
    const data = load([1, 2, 3, 4, 5, 100].map((n) => ({ g: 'a', n })).concat([50, 60].map((n) => ({ g: 'b', n }))));
    const v = view<BoxesView>(data, 'box', [x('g'), y('n')]);
    expect(v.boxes.map((b) => b.group)).toEqual(['b', 'a']);
    expect(v.boxes[1]).toMatchObject({ min: 1, q1: 2.25, median: 3.5, q3: 4.75, max: 5, rows: 6, outliers: [100] });
  });
});

describe('hierarchy', () => {
  it('nests values with counts and shares', () => {
    const v = view<HierarchyView>(countries, 'treelike', [levels('Continent', 'Region')]);
    expect(v.root).toMatchObject({ name: 'All', path: '', level: null, value: 10, share: 1, shareOfParent: 1 });
    expect(v.levels).toEqual([{ column: 'Continent', distinct: 4 }, { column: 'Region', distinct: 7 }]);
    const asia = v.root.children.find((c) => c.name === 'Asia')!;
    expect(asia).toMatchObject({ value: 3, share: 0.3, level: 'Continent', depth: 1 });
    expect(asia.children[0]).toMatchObject({ name: 'Eastern Asia', path: 'Asia / Eastern Asia', value: 2, share: 0.2 });
    expect(asia.children[0]!.shareOfParent).toBeCloseTo(2 / 3);
    expect(v.measure).toBe('Rows');
  });
  it('sorts children, folds nodes and limits each parent', () => {
    const v = view<HierarchyView>(countries, 'treelike', [levels('Continent', 'Country'), { type: 'set_sort', by: 'label' }, { type: 'set_limit', limit: 2 }, { type: 'toggle_node', path: 'Asia' }]);
    expect(v.root.children.map((c) => c.name)).toEqual(['Africa', 'Asia']);
    expect(v.root.hiddenChildren).toBe(2);
    expect(v.root.children[1]).toMatchObject({ collapsed: true, children: [], hiddenChildren: 3 });
  });
  it('shares a sum by value and a mean by rows', () => {
    const sum = view<HierarchyView>(countries, 'treelike', [levels('Continent'), y('GDP'), { type: 'set_aggregate', aggregate: 'sum' }]);
    expect(sum.measure).toBe('Sum of GDP');
    expect(sum.root.children[0]!.share).toBeCloseTo(25600 / sum.root.value);
    const mean = view<HierarchyView>(countries, 'treelike', [levels('Continent'), y('GDP'), { type: 'set_aggregate', aggregate: 'mean' }]);
    expect(mean.root.children.find((c) => c.name === 'Asia')!.share).toBe(0.3);
  });
  it('draws at most 2,000 nodes and counts the rest', () => {
    const v = view<HierarchyView>(big, 'treelike', [levels('Kind', 'Name'), { type: 'set_limit', limit: null }]);
    const count = (n: TreeNode): number => 1 + n.children.reduce((a, c) => a + count(c), 0);
    const hidden = (n: TreeNode): number => n.hiddenChildren + n.children.reduce((a, c) => a + hidden(c), 0);
    expect(count(v.root)).toBe(2000);
    expect(count(v.root) + hidden(v.root)).toBe(6008);
    expect(v.root.children).toHaveLength(7);
  });
});

describe('every chart type', () => {
  it('draws its default state, with labels, in the kind its spec promises', () => {
    for (const data of [countries, big]) {
      for (const spec of CHART_SPECS) {
        if (data === big && spec.id === 'bubble') continue; // It has only two number columns.
        const v = view<SeriesView>(data, spec.id);
        expect(v.kind, spec.id).toBe(spec.view);
        expect(v.labels.title, spec.id).not.toBe('');
      }
    }
  });
  it('says what is missing instead of throwing', () => {
    const names = load([{ Name: 'a' }, { Name: 'b' }]);
    expect(view<EmptyView>(names, 'scatter')).toMatchObject({ kind: 'empty', message: expect.stringMatching(/Horizontal axis and Vertical axis/) });
    expect(view<EmptyView>(countries, 'bar', [{ type: 'add_filter', filter: { column: 'GDP', op: 'gt', value: 1e9 } }])).toMatchObject({ kind: 'empty', message: expect.stringMatching(/No rows match the filters \(GDP above 1000000000\)/) });
    expect(view<EmptyView>(countries, 'treelike', [levels()]).kind).toBe('empty');
    expect(computeView({ ...defaultState('bar', countries.profile), encoding: { x: 'Gone' } }, countries.rows, countries.profile).kind).toBe('empty');
  });
});
