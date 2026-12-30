/** Views for the chart lab: one per chart type, hand-made but for LifeFlow's, which vizkit works out. Figures are rounded or invented. */
import { computeView, profileDataset } from 'vizkit';
import type { BinsView, BoxesView, ChartView, ColumnProfile, DatasetProfile, HierarchyView, Labels, PointsView, SeriesView, TreeNode, VizState } from 'vizkit';

/** continent > region > [country, population in millions, GDP per person, life expectancy, government] */
const WORLD: Record<string, Record<string, [string, number, number, number, string][]>> = {
  Africa: {
    'Eastern Africa': [['Ethiopia', 126, 1200, 67, 'Republic'], ['Kenya', 55, 2100, 64, 'Republic'], ['Tanzania', 67, 1200, 67, 'Republic'], ['Uganda', 48, 1000, 64, 'Republic'], ['Rwanda', 14, 1000, 67, 'Republic']],
    'Northern Africa': [['Egypt', 112, 3500, 70, 'Republic'], ['Morocco', 37, 3700, 75, 'Monarchy'], ['Algeria', 45, 5200, 77, 'Republic']],
    'Southern Africa': [['South Africa', 60, 6200, 61, 'Republic'], ['Botswana', 2.6, 7200, 65, 'Republic']],
    'Western Africa': [['Nigeria', 223, 1600, 54, 'Federal republic'], ['Ghana', 34, 2200, 64, 'Republic'], ['Senegal', 18, 1700, 68, 'Republic'], ['Mali', 23, 900, 59, 'Transitional']],
  },
  Asia: {
    'Eastern Asia': [['China', 1411, 12600, 78, 'Republic'], ['Japan', 124, 33800, 84, 'Monarchy'], ['South Korea', 52, 33100, 83, 'Republic'], ['Mongolia', 3.4, 5800, 72, 'Republic']],
    'Southeast Asia': [['Indonesia', 277, 4900, 68, 'Republic'], ['Vietnam', 99, 4300, 74, 'Republic'], ['Thailand', 72, 7200, 79, 'Monarchy'], ['Philippines', 117, 3700, 69, 'Republic'], ['Malaysia', 34, 11600, 75, 'Monarchy']],
    'Southern and Central Asia': [['India', 1428, 2500, 67, 'Federal republic'], ['Pakistan', 240, 1400, 66, 'Federal republic'], ['Bangladesh', 173, 2500, 72, 'Republic'], ['Kazakhstan', 20, 13100, 70, 'Republic']],
    'Middle East': [['Saudi Arabia', 37, 28900, 77, 'Monarchy'], ['Türkiye', 85, 13000, 76, 'Republic'], ['Israel', 9.8, 52000, 83, 'Republic']],
  },
  Europe: {
    'Western Europe': [['France', 68, 44500, 82, 'Republic'], ['Germany', 84, 52700, 81, 'Federal republic'], ['Netherlands', 18, 62500, 82, 'Monarchy'], ['Switzerland', 8.8, 99900, 84, 'Federal republic']],
    'Southern Europe': [['Italy', 59, 38400, 83, 'Republic'], ['Spain', 48, 32700, 83, 'Monarchy'], ['Greece', 10, 22900, 80, 'Republic']],
    'Nordic Countries': [['Sweden', 10.5, 56300, 83, 'Monarchy'], ['Norway', 5.5, 87900, 83, 'Monarchy'], ['Finland', 5.6, 53700, 82, 'Republic']],
    'Eastern Europe': [['Poland', 37, 22100, 77, 'Republic'], ['Ukraine', 37, 5200, 70, 'Republic'], ['Romania', 19, 18400, 74, 'Republic']],
  },
  'North America': {
    'North America': [['United States', 335, 81700, 77, 'Federal republic'], ['Canada', 40, 53400, 82, 'Monarchy']],
    'Central America': [['Mexico', 128, 13900, 75, 'Federal republic'], ['Guatemala', 18, 5800, 69, 'Republic'], ['Costa Rica', 5.2, 16600, 77, 'Republic']],
    Caribbean: [['Cuba', 11, 9500, 78, 'Republic'], ['Jamaica', 2.8, 6900, 70, 'Monarchy']],
  },
  Oceania: { 'Australia and New Zealand': [['Australia', 26, 64700, 83, 'Monarchy'], ['New Zealand', 5.2, 48500, 82, 'Monarchy']], Melanesia: [['Fiji', 0.9, 5900, 68, 'Republic']] },
  'South America': { 'South America': [['Brazil', 216, 10000, 73, 'Federal republic'], ['Argentina', 46, 13700, 75, 'Federal republic'], ['Colombia', 52, 7000, 73, 'Republic'], ['Peru', 34, 7800, 72, 'Republic'], ['Chile', 20, 17100, 79, 'Republic']] },
};

export const ROWS = Object.entries(WORLD).flatMap(([Continent, regions]) => Object.entries(regions).flatMap(([Region, list]) =>
  list.map(([Country, pop, gdp, life, Government]) => ({ Country, Continent, Region, Government, Population: pop * 1e6, 'GDP per person': gdp, 'Life expectancy': life }))));
type WorldRow = (typeof ROWS)[number];

const category = (name: keyof WorldRow, type: ColumnProfile['type'] = 'category'): ColumnProfile => {
  const counts = new Map<string, number>();
  for (const r of ROWS) counts.set(String(r[name]), (counts.get(String(r[name])) ?? 0) + 1);
  const top = [...counts].map(([value, count]) => ({ value, count })).sort((a, b) => b.count - a.count);
  return { name, type, count: ROWS.length, missing: 0, distinct: counts.size, top: top.slice(0, 10), sample: top.slice(0, 3).map((t) => t.value) };
};
const quart = (v: number[]) => {
  const s = [...v].sort((a, b) => a - b), q = (p: number) => s[Math.round((s.length - 1) * p)]!;
  return { min: s[0]!, q1: q(0.25), median: q(0.5), mean: s.reduce((a, b) => a + b, 0) / s.length, q3: q(0.75), max: s[s.length - 1]! };
};
const numeric = (name: keyof WorldRow): ColumnProfile => {
  const v = ROWS.map((r) => Number(r[name]));
  return { name, type: 'number', count: v.length, missing: 0, distinct: new Set(v).size, numeric: { ...quart(v), sd: 1 }, sample: v.slice(0, 3).map(String) };
};
export const PROFILE: DatasetProfile = {
  rowCount: ROWS.length,
  columns: [category('Country', 'text'), category('Continent'), category('Region'), category('Government'), numeric('Population'), numeric('GDP per person'), numeric('Life expectancy')],
};

const state = (chartType: string, encoding: VizState['encoding'], more: Partial<VizState> = {}): VizState => ({
  chartType, encoding, aggregate: encoding.y ? 'mean' : 'count', sort: { by: 'value', order: 'desc' }, filters: [], limit: null, options: {}, collapsed: [], ...more,
});
const series = (labels: Labels, x: string[], groups: string[], value: (x: string, g: string, i: number, j: number) => number | null, xType: SeriesView['xType'] = 'category'): SeriesView => ({
  kind: 'series', labels, xType, x, groups, hidden: 0,
  points: x.flatMap((xv, i) => groups.flatMap((group, j) => { const v = value(xv, group, i, j); return v === null ? [] : [{ x: xv, group, value: v, rows: Math.max(1, Math.round(v) % 40) }]; })),
});

const continents = ['Asia', 'Africa', 'Europe', 'North America', 'South America', 'Oceania'];
const of = (test: (r: WorldRow) => boolean) => ROWS.filter(test);
const months = Array.from({ length: 36 }, (_, i) => `${2022 + Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}-01`);
const wave = (i: number, j: number) => Math.round(42000 + j * 14000 + i * (900 - j * 260) + Math.sin(i / 1.9 + j) * 7000);
const genres = ['Action', 'Comedy', 'Drama', 'Documentary'];

export function treeView(levels: (keyof WorldRow)[], collapsed: string[] = [], limit: number | null = null): HierarchyView {
  const total = ROWS.length;
  const make = (rows: WorldRow[], depth: number, name: string, path: string, parent: number): TreeNode => {
    const level = levels[depth];
    const shut = collapsed.includes(path);
    const by = new Map<string, WorldRow[]>();
    if (level) for (const r of rows) by.set(String(r[level]), [...(by.get(String(r[level])) ?? []), r]);
    const kids = [...by].sort((a, b) => b[1].length - a[1].length);
    const drawn = shut ? [] : kids.slice(0, limit ?? kids.length);
    return {
      name, path, depth, level: depth ? String(levels[depth - 1]) : null, value: rows.length, rows: rows.length, share: rows.length / total, shareOfParent: rows.length / parent,
      collapsed: shut, children: drawn.map(([k, v]) => make(v, depth + 1, k, path ? `${path} / ${k}` : k, rows.length)), hiddenChildren: kids.length - drawn.length,
    };
  };
  return {
    kind: 'hierarchy', labels: { title: `Rows by ${levels.join(', then ')}`, subtitle: limit ? `Top ${limit} in each branch` : '' }, measure: 'Rows',
    levels: levels.map((c) => ({ column: String(c), distinct: new Set(ROWS.map((r) => r[c])).size })), root: make(ROWS, 0, 'All', '', total),
  };
}

const points = (labels: Labels, type: 'scatter' | 'bubble' | 'strip'): PointsView => ({
  kind: 'points', labels, groups: continents, total: ROWS.length, correlation: type === 'strip' ? null : 0.71,
  points: ROWS.map((r) => ({
    x: type === 'strip' ? continents.indexOf(r.Continent) : r['GDP per person'], y: r['Life expectancy'], group: r.Continent, size: type === 'bubble' ? r.Population : null, label: r.Country,
  })),
});
const life = ROWS.map((r) => r['Life expectancy']);
const bins: BinsView = {
  kind: 'bins', labels: { title: 'Distribution of Life expectancy', subtitle: '', x: 'Life expectancy', y: 'Rows' }, groups: [''], stats: quart(life),
  bins: Array.from({ length: 16 }, (_, i) => ({ x0: 52 + i * 2, x1: 54 + i * 2, group: '', count: life.filter((v) => v >= 52 + i * 2 && v < 54 + i * 2).length })),
};
const boxes: BoxesView = {
  kind: 'boxes', labels: { title: 'Spread of Life expectancy by Continent', subtitle: '', x: 'Continent', y: 'Life expectancy' },
  boxes: continents.map((group) => {
    const v = of((r) => r.Continent === group).map((r) => r['Life expectancy']), q = quart(v), reach = 1.5 * (q.q3 - q.q1);
    const inside = v.filter((x) => x >= q.q1 - reach && x <= q.q3 + reach);
    return { group, ...q, min: Math.min(...inside), max: Math.max(...inside), rows: v.length, outliers: v.filter((x) => !inside.includes(x)) };
  }),
};
const gdpOf = (c: string) => { const v = of((r) => r.Continent === c).map((r) => r['GDP per person']); return v.reduce((a, b) => a + b, 0) / v.length; };
const popOf = (c: string) => of((r) => r.Continent === c).reduce((s, r) => s + r.Population, 0);
const govs = ['Republic', 'Federal republic', 'Monarchy', 'Transitional'];
const countBy = (c: string, g: string) => of((r) => r.Continent === c && r.Government === g).length || null;
const byGdp = [...ROWS].sort((a, b) => b['GDP per person'] - a['GDP per person']);
const longNames = ['Security & defence', 'Health, wellbeing and social care', 'Primary and secondary education', 'Transport and infrastructure', 'Housing, community and environment', 'Research, development and innovation', 'Culture, media and sport', 'Agriculture, fisheries and rural affairs'];

/** Made-up help desk events, for LifeFlow: every ticket is opened, most are answered and solved. */
export const EVENT_ROWS = Array.from({ length: 90 }, (_, i) => {
  const path = [['Opened', 'Replied', 'Solved'], ['Opened', 'Replied', 'Solved'], ['Opened', 'Replied', 'Asked again', 'Replied', 'Solved'], ['Opened', 'Escalated', 'Replied'], ['Opened']][(i * 7) % 5]!;
  return path.map((Event, n) => ({ 'Ticket ID': `T-${i + 1}`, Event, Time: new Date(Date.UTC(2025, 0, 1 + (i % 28), n * (2 + (i % 3)) + (Event === 'Solved' ? 30 : 0))).toISOString() }));
}).flat();
const lifeflowState = state('lifeflow', { case: 'Ticket ID', event: 'Event', time: 'Time' });

/** As many nodes as vizkit ever sends, to check speed. */
function bigTree(): HierarchyView {
  const node = (name: string, path: string, depth: number, rows: number, children: TreeNode[]): TreeNode =>
    ({ name, path, depth, level: depth ? ['Continent', 'Country'][depth - 1]! : null, value: rows, rows, share: rows / 1960, shareOfParent: depth === 2 ? 1 / 48 : rows / 1960, collapsed: false, children, hiddenChildren: 0 });
  const groups = Array.from({ length: 40 }, (_, i) => node(`Group ${i + 1}`, `Group ${i + 1}`, 1, 48, Array.from({ length: 48 }, (_, j) => node(`Item ${j + 1}`, `Group ${i + 1} / Item ${j + 1}`, 2, 1, []))));
  return { kind: 'hierarchy', labels: { title: 'Two thousand nodes', subtitle: '' }, measure: 'Rows', levels: [{ column: 'Continent', distinct: 40 }, { column: 'Country', distinct: 48 }], root: node('All', '', 0, 1960, groups) };
}

export interface Fixture { id: string; note?: string; view: ChartView; state: VizState }
const gdp = { x: 'Continent', y: 'GDP per person' };
const cont = continents.slice().sort((a, b) => gdpOf(b) - gdpOf(a));
const trend = { x: 'Month', y: 'Revenue', color: 'Genre' };
const seasons = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export const FIXTURES: Fixture[] = [
  { id: 'treelike', view: treeView(['Continent', 'Region', 'Government']), state: state('treelike', { levels: ['Continent', 'Region', 'Government'] }) },
  { id: 'bar', view: series({ title: 'Mean GDP per person by Continent', subtitle: '', x: 'Continent', y: 'Mean of GDP per person' }, cont, [''], (c) => gdpOf(c)), state: state('bar', gdp) },
  { id: 'bar-many', note: 'many bars', view: series({ title: 'GDP per person by Country', subtitle: 'Sorted by value', x: 'Country', y: 'Mean of GDP per person' }, byGdp.map((r) => r.Country), [''], (_x, _g, i) => byGdp[i]!['GDP per person']), state: state('bar', { x: 'Country', y: 'GDP per person' }, { options: { orientation: 'horizontal', showValues: true } }) },
  { id: 'bar-long', note: 'long names, told to stay vertical', view: series({ title: 'Budget by Department', subtitle: '', x: 'Department', y: 'Sum of Budget' }, longNames, [''], (_x, _g, i) => 9.4e9 / (i + 1.3) - 1e9), state: state('bar', { x: 'Department', y: 'Budget' }, { options: { orientation: 'vertical' } }) },
  { id: 'grouped_bar', view: series({ title: 'Rows by Continent and Government', subtitle: '', x: 'Continent', y: 'Rows', color: 'Government' }, continents, govs, countBy), state: state('grouped_bar', { x: 'Continent', color: 'Government' }) },
  { id: 'stacked_bar', view: series({ title: 'Rows by Continent and Government', subtitle: '', x: 'Continent', y: 'Rows', color: 'Government' }, continents, govs, countBy), state: state('stacked_bar', { x: 'Continent', color: 'Government' }, { options: { showValues: true } }) },
  { id: 'lollipop', view: series({ title: 'Mean GDP per person by Continent', subtitle: '', x: 'Continent', y: 'Mean of GDP per person' }, cont, [''], (c) => gdpOf(c)), state: state('lollipop', gdp, { options: { orientation: 'horizontal', showValues: true } }) },
  { id: 'line', view: series({ title: 'Revenue by Month', subtitle: '', x: 'Month', y: 'Sum of Revenue' }, months, [''], (_x, _g, i) => wave(i, 1), 'date'), state: state('line', { x: 'Month', y: 'Revenue' }) },
  { id: 'multi_line', view: series({ title: 'Revenue by Month and Genre', subtitle: '', x: 'Month', y: 'Sum of Revenue', color: 'Genre' }, months, genres, (_x, _g, i, j) => (j === 3 && i < 8 ? null : wave(i, j)), 'date'), state: state('multi_line', trend) },
  { id: 'area', view: series({ title: 'Films released by Year', subtitle: '', x: 'Year', y: 'Rows' }, Array.from({ length: 24 }, (_, i) => String(2000 + i)), [''], (_x, _g, i) => 320 + i * 31 + Math.round(Math.cos(i) * 60), 'number'), state: state('area', { x: 'Year' }) },
  { id: 'stacked_area', view: series({ title: 'Revenue by Month and Genre', subtitle: '', x: 'Month', y: 'Sum of Revenue', color: 'Genre' }, months, genres, (_x, _g, i, j) => (j === 3 && i < 8 ? null : wave(i, j)), 'date'), state: state('stacked_area', trend) },
  { id: 'pie', view: series({ title: 'Population by Continent', subtitle: '', x: 'Continent', y: 'Sum of Population' }, continents, [''], (c) => popOf(c)), state: state('pie', { x: 'Continent', y: 'Population' }, { aggregate: 'sum' }) },
  { id: 'donut', view: series({ title: 'Rows by Government', subtitle: '', x: 'Government', y: 'Rows' }, govs, [''], (g) => of((r) => r.Government === g).length), state: state('donut', { x: 'Government' }) },
  { id: 'histogram', view: bins, state: state('histogram', { x: 'Life expectancy' }) },
  { id: 'box', view: boxes, state: state('box', { x: 'Continent', y: 'Life expectancy' }) },
  { id: 'strip', view: points({ title: 'Life expectancy by Continent', subtitle: '', x: 'Continent', y: 'Life expectancy' }, 'strip'), state: state('strip', { x: 'Continent', y: 'Life expectancy' }) },
  { id: 'scatter', view: points({ title: 'Life expectancy against GDP per person', subtitle: '', x: 'GDP per person', y: 'Life expectancy', color: 'Continent' }, 'scatter'), state: state('scatter', { x: 'GDP per person', y: 'Life expectancy', color: 'Continent' }, { options: { trend: true } }) },
  { id: 'bubble', view: points({ title: 'Life expectancy against GDP per person', subtitle: '', x: 'GDP per person', y: 'Life expectancy', color: 'Continent', size: 'Population' }, 'bubble'), state: state('bubble', { x: 'GDP per person', y: 'Life expectancy', color: 'Continent', size: 'Population' }, { options: { logX: true } }) },
  { id: 'heatmap', view: series({ title: 'Mean temperature by Month and City', subtitle: '', x: 'Month', y: 'Mean of Temperature', color: 'City' }, seasons, ['Cairo', 'Helsinki', 'Lima', 'Sydney', 'Tokyo'], (_x, _g, i, j) => Math.round((([22, 6, 19, 18, 16][j]! + [8, 12, 3, -6, 11][j]! * -Math.cos((i / 12) * 2 * Math.PI)) * 10)) / 10), state: state('heatmap', { x: 'Month', y: 'Temperature', color: 'City' }, { options: { showValues: true } }) },
  { id: 'treemap', view: treeView(['Continent', 'Region']), state: state('treemap', { levels: ['Continent', 'Region'] }) },
  { id: 'sunburst', view: treeView(['Continent', 'Region', 'Government']), state: state('sunburst', { levels: ['Continent', 'Region', 'Government'] }) },
  { id: 'radar', view: series({ title: 'Mean score by Skill and Team', subtitle: '', x: 'Skill', y: 'Mean of Score', color: 'Team' }, ['Attack', 'Defence', 'Passing', 'Stamina', 'Set pieces', 'Discipline'], ['Rovers', 'United'], (_x, _g, i, j) => 50 + ((i * 17 + j * 23) % 45)), state: state('radar', { x: 'Skill', y: 'Score', color: 'Team' }) },
  { id: 'lifeflow', view: computeView(lifeflowState, EVENT_ROWS, profileDataset(EVENT_ROWS)), state: lifeflowState },
  { id: 'treelike-limit', note: 'top 3 per branch, one folded', view: treeView(['Government', 'Continent', 'Country'], ['Republic / Africa'], 3), state: state('treelike', { levels: ['Government', 'Continent', 'Country'] }, { limit: 3, collapsed: ['Republic / Africa'] }) },
  { id: 'treelike-big', note: '2,000 nodes', view: bigTree(), state: state('treelike', { levels: ['Continent', 'Country'] }) },
  { id: 'empty', view: { kind: 'empty', labels: { title: 'Bar chart', subtitle: '' }, message: 'Choose a column for the categories to draw this chart.' }, state: state('bar', {}) },
];
