import { limitText, measureText, validateState } from './actions';
import { getChartDef, getChartSpec } from './charts';
import { blankReason, isBlank, NO_REASON } from './empty';
import { filterRows, filterText } from './filters';
import { findRole, isOrdered, isTrend } from './fit';
import { sequenceTree } from './sequences';
import { aggregateRows, cellText, clean, evenSample, hasNaturalOrder, labelComparer, MISSING, niceStep, pearson, plural, quantile, summarize } from './stats';
import type {
  BinsView, BoxesView, ChartSpec, ChartView, ColumnProfile, DatasetProfile, EmptyView, HierarchyView, Labels, PointsView, Row, SeriesView, TreeNode, VizState,
} from './types';

export const MAX_X = 200;
export const MAX_GROUPS = 20;
export const MAX_POINTS = 2000;
export const MAX_NODES = 2000;
export const OTHER = 'Other';

const upper = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** Whether node and slice values add up to the whole, so a share of the value means something. */
export const addsUp = (state: VizState): boolean => state.aggregate === 'count' || state.aggregate === 'sum' || !state.encoding.y;

/** Whether values are drawn as shares of 1 because the user asked for percent. */
export const isShares = (state: VizState): boolean => state.options.normalize === true;

// ---------- Labels ----------

function makeLabels(state: VizState, spec: ChartSpec, notes: string[] = []): Labels {
  const { x, y, color, size, levels } = state.encoding;
  const measure = upper(measureText(state));
  const short = !y || state.aggregate === 'count' ? 'Number of rows' : state.aggregate === 'distinct' ? `Different values of ${y}` : `${{ sum: 'Total', mean: 'Mean', median: 'Median', min: 'Minimum', max: 'Maximum' }[state.aggregate]} ${y}`;
  const by = (...columns: (string | undefined)[]) => {
    const names = columns.filter(Boolean);
    return names.length ? ` by ${names.join(' and ')}` : '';
  };
  const parts = [...notes];
  if (state.limit !== null && spec.supports.limit) parts.unshift(upper(limitText(state)) + (spec.view === 'hierarchy' ? ' under each node' : ''));
  parts.push(...state.filters.map(filterText));
  const subtitle = parts.join(' · ');
  const labels = (title: string, rest: Partial<Labels>): Labels => {
    const all: Labels = { title, subtitle };
    for (const [k, v] of Object.entries(rest)) if (v !== undefined) all[k as keyof Labels] = v;
    return all;
  };
  switch (spec.view) {
    case 'bins': return labels(`Distribution of ${x ?? 'a number'}${by(color)}`, { x, y: 'Number of rows', color });
    case 'boxes': return labels(`Spread of ${y ?? 'a number'}${by(x)}`, { x, y });
    case 'points':
      if (getChartDef(spec.id).lanes) return labels(`${y ?? 'Values'}${by(x)}, one dot per row`, { x, y, color: x });
      return labels(`${y ?? 'One number'} against ${x ?? 'another'}${by(color)}`, { x, y, color, size });
    case 'sequences': {
      const { case: id, event } = state.encoding;
      return labels(`Event sequences${id ? ` by ${id}` : ''}`, { x: 'Time from the first event', y: 'Cases', color: event });
    }
    case 'hierarchy': return labels(levels?.length ? `${short} by ${levels.join(', then ')}` : short, { y: measure });
    default:
      if (getChartDef(spec.id).slices) return labels(short + by(x), { x, y: measure, color: x });
      return labels(short + by(x, color), { x, y: isShares(state) ? `Share of ${measureText(state)}` : measure, color });
  }
}

const empty = (labels: Labels, message: string): EmptyView => ({ kind: 'empty', labels, message });

// ---------- Horizontal axis keys ----------

interface AxisKeys { key: (r: Row) => string | null; note?: string }

/** Turns x cells into labels. Long date and number axes are combined into rounder steps so at most MAX_X remain. */
function axisKeys(rows: Row[], column: ColumnProfile): AxisKeys {
  const { name, type } = column;
  if (!isOrdered(column)) return { key: (r) => cellText(r[name]) };
  const seen = new Set<string | number>();
  for (const r of rows) {
    const v = r[name];
    if (v !== null && v !== undefined) seen.add(v as string | number);
  }
  const values = [...seen];
  const plain: AxisKeys = { key: (r) => (r[name] == null ? null : String(r[name])) };
  if (values.length <= MAX_X) return plain;
  if (type === 'date') {
    const week = (d: string) => {
      const t = new Date(`${d.slice(0, 10)}T00:00:00Z`);
      t.setUTCDate(t.getUTCDate() - ((t.getUTCDay() + 6) % 7));
      return t.toISOString().slice(0, 10);
    };
    const steps: [string, (d: string) => string][] = [
      ['day', (d) => d.slice(0, 10)], ['week', week], ['month', (d) => `${d.slice(0, 7)}-01`], ['year', (d) => `${d.slice(0, 4)}-01-01`],
    ];
    const [unit, cut] = steps.find(([, f]) => new Set(values.map((v) => f(String(v)))).size <= MAX_X) ?? steps[3]!;
    return { key: (r) => (r[name] == null ? null : cut(String(r[name]))), note: `${name} combined by ${unit}` };
  }
  const numbers = values as number[];
  const { min, max } = numbers.reduce((a, v) => ({ min: Math.min(a.min, v), max: Math.max(a.max, v) }), { min: Infinity, max: -Infinity });
  const step = niceStep(max - min, 100);
  return { key: (r) => (r[name] == null ? null : String(clean(Math.floor((r[name] as number) / step) * step))), note: `${name} combined in steps of ${step}` };
}

// ---------- Groups ----------

/**
 * The groups to draw, at most MAX_GROUPS, and which group each row is in. Largest first, except numbers, months and
 * weekdays, which keep their own order. The rest become "Other".
 */
function makeGroups(rows: Row[], column: string | undefined, size: (rows: Row[]) => number): { groups: string[]; of: (r: Row) => string } {
  if (!column) return { groups: [''], of: () => '' };
  const members = groupRows(rows, (r) => cellText(r[column]));
  const ranked = [...members].map(([name, own]) => ({ name, size: size(own) })).sort((a, b) => b.size - a.size).map((g) => g.name);
  const kept = ranked.length > MAX_GROUPS ? ranked.slice(0, MAX_GROUPS) : ranked;
  if (hasNaturalOrder(kept)) kept.sort(labelComparer(kept));
  const set = new Set(kept);
  const groups = ranked.length > MAX_GROUPS && !set.has(OTHER) ? [...kept, OTHER] : kept;
  return { groups, of: (r) => (set.has(cellText(r[column])) ? cellText(r[column]) : OTHER) };
}

function groupRows(rows: Row[], key: (r: Row) => string | null): Map<string, Row[]> {
  const map = new Map<string, Row[]>();
  for (const r of rows) {
    const k = key(r);
    if (k === null) continue;
    const own = map.get(k);
    if (own) own.push(r);
    else map.set(k, [r]);
  }
  return map;
}

/** Sorts marks in place of the state's sort. Ties keep label order, so the result never depends on the data's order. */
function sortMarks<T extends { name: string; value: number }>(marks: T[], sort: VizState['sort']): T[] {
  if (sort.by === 'none') return marks;
  const compare = labelComparer(marks.map((m) => m.name));
  const sign = sort.order === 'asc' ? 1 : -1;
  return marks.sort((a, b) => (sort.by === 'value' ? sign * (a.value - b.value) || compare(a.name, b.name) : sign * compare(a.name, b.name)));
}

// ---------- One function for each kind of view ----------

function seriesView(state: VizState, spec: ChartSpec, rows: Row[], profile: DatasetProfile): ChartView {
  const { x, y, color } = state.encoding;
  const column = profile.columns.find((c) => c.name === x)!;
  const measure = (own: Row[]) => aggregateRows(own, state.aggregate, y);
  const axis = axisKeys(rows, column);
  const notes = axis.note ? [axis.note] : [];
  const members = groupRows(rows, axis.key);
  let marks = [...members].flatMap(([name, own]) => {
    const value = measure(own);
    return value === null ? [] : [{ name, value }];
  });
  const def = getChartDef(spec.id);
  if (def.slices) {
    const drawable = marks.filter((m) => m.value > 0);
    if (drawable.length < marks.length) notes.push(`${plural(marks.length - drawable.length, 'value')} of zero or less left out`);
    marks = drawable;
  }
  const sort: VizState['sort'] = isTrend(spec) && isOrdered(column) && state.sort.by !== 'value' ? { by: 'label', order: 'asc' } : state.sort;
  sortMarks(marks, sort);

  let hidden = 0;
  const limit = Math.min(spec.supports.limit ? state.limit ?? MAX_X : MAX_X, MAX_X);
  if (marks.length > limit) {
    const rest = marks.slice(limit);
    marks = marks.slice(0, limit);
    if (def.slices) {
      // Dropping slices would inflate the shares of the others, so the rest become one slice.
      const others = rest.flatMap((m) => members.get(m.name)!);
      const existing = marks.some((m) => m.name === OTHER);
      const name = existing ? `${OTHER} (${rest.length} more)` : OTHER;
      members.set(name, others);
      marks.push({ name, value: measure(others) ?? 0 });
      notes.push(`the other ${rest.length} combined`);
    } else {
      hidden = rest.length;
      if (state.limit === null || state.limit > MAX_X || !spec.supports.limit) notes.push(`showing ${MAX_X} of ${MAX_X + hidden}`);
    }
  }
  const labels = makeLabels(state, spec, notes);
  if (!marks.length) return empty(labels, `There are no values of ${y ?? x} to draw. Pick another column or remove a filter.`);

  const shown = marks.flatMap((m) => members.get(m.name)!);
  const usesColor = !!color && !!findRole(spec, 'color');
  const { groups, of } = makeGroups(shown, usesColor ? color : undefined, (own) => (addsUp(state) ? measure(own) ?? 0 : own.length));
  if (def.grid && sort.by !== 'none') {
    const other = groups.includes(OTHER);
    const ranked = groups.filter((g) => g !== OTHER);
    if (sort.by === 'label') ranked.sort((a, b) => (sort.order === 'asc' ? 1 : -1) * labelComparer(ranked)(a, b));
    groups.splice(0, groups.length, ...ranked, ...(other ? [OTHER] : []));
  }
  const points: SeriesView['points'] = [];
  for (const m of marks) {
    const byGroup = groupRows(members.get(m.name)!, of);
    for (const group of groups) {
      const own = byGroup.get(group);
      const value = own ? measure(own) : null;
      if (own && value !== null) points.push({ x: m.name, group, value, rows: own.length });
    }
  }
  if (isShares(state)) {
    // Each stack becomes 1. On a radar it is each shape, since that is what its viewers compare.
    const whole = (p: SeriesView['points'][number]) => (def.sharesByGroup ? p.group : p.x);
    const totals = new Map<string, number>();
    for (const p of points) totals.set(whole(p), (totals.get(whole(p)) ?? 0) + Math.abs(p.value));
    for (const p of points) p.value = totals.get(whole(p)) ? clean(p.value / totals.get(whole(p))!) : 0;
  }
  return { kind: 'series', labels, xType: column.type, x: marks.map((m) => m.name), groups, points, hidden };
}

/** The column that best names a row: the one with the most different values among text and category columns. */
export function nameColumn(profile: DatasetProfile): string | undefined {
  const names = profile.columns.filter((c) => c.type === 'text' || c.type === 'category').sort((a, b) => b.distinct - a.distinct);
  return names[0] && names[0].distinct > 1 ? names[0].name : undefined;
}

function pointsView(state: VizState, spec: ChartSpec, rows: Row[], profile: DatasetProfile): ChartView {
  const { x, y, color, size } = state.encoding;
  const name = nameColumn(profile);
  const number = (r: Row, column: string | undefined) => (column && typeof r[column] === 'number' ? (r[column] as number) : null);
  const lanes = !!getChartDef(spec.id).lanes;
  let usable = rows.filter((r) => number(r, y) !== null && (lanes || (number(r, x) !== null && (!size || number(r, size) !== null))));
  const notes: string[] = [];
  const left = rows.length - usable.length;
  if (left > 0) notes.push(`${plural(left, 'row')} without a value left out`);

  let groups: string[];
  let of: (r: Row) => string;
  if (lanes) {
    const picked = medianGroups(usable, state);
    groups = picked.groups.map((g) => g.name);
    if (picked.capped) notes.push(`showing ${groups.length} of ${groups.length + picked.hidden} groups`);
    const kept = new Set(groups);
    of = (r) => (x ? cellText(r[x]) : '');
    usable = usable.filter((r) => kept.has(of(r)));
  } else {
    ({ groups, of } = makeGroups(usable, color, (own) => own.length));
  }
  const total = usable.length;
  const drawn = evenSample(usable, MAX_POINTS);
  if (drawn.length < total) notes.push(`an even sample of ${plural(drawn.length, 'row')} out of ${total.toLocaleString('en-US')}`);
  const labels = makeLabels(state, spec, notes);
  if (!total) return empty(labels, `No rows have a value for ${lanes ? y : `both ${x} and ${y}`}. Pick another column or remove a filter.`);
  const index = new Map(groups.map((g, i) => [g, i]));
  const view: PointsView = {
    kind: 'points', labels, groups, total,
    points: drawn.map((r) => ({
      x: lanes ? index.get(of(r))! : number(r, x)!, y: number(r, y)!, group: of(r), size: number(r, size), label: name ? cellText(r[name]) : '',
    })),
    correlation: lanes ? null : pearson(usable.map((r) => number(r, x)!), usable.map((r) => number(r, y)!)),
  };
  return view;
}

function binsView(state: VizState, spec: ChartSpec, rows: Row[]): ChartView {
  const { x, color } = state.encoding;
  const usable = rows.filter((r) => typeof r[x!] === 'number');
  const left = rows.length - usable.length;
  const labels = makeLabels(state, spec, left ? [`${plural(left, 'row')} without a value left out`] : []);
  if (!usable.length) return empty(labels, `No rows have a value for ${x}. Pick another column or remove a filter.`);
  const values = usable.map((r) => r[x!] as number);
  const stats = summarize(values);
  const count = typeof state.options.bins === 'number' ? state.options.bins : 20;
  // Whole numbers never get bins narrower than 1, which would leave false gaps.
  const step = stats.max === stats.min ? 1 : Math.max(niceStep(stats.max - stats.min, count), values.every(Number.isInteger) ? 1 : 0);
  const first = Math.floor(clean(stats.min / step));
  const last = Math.max(first, Math.ceil(clean(stats.max / step)) - 1);
  const { groups, of } = makeGroups(usable, color, (own) => own.length);
  const counts = new Map<string, number>();
  for (const r of usable) {
    const i = Math.min(last, Math.floor(clean((r[x!] as number) / step)));
    const key = `${i}|${of(r)}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const bins: BinsView['bins'] = [];
  for (let i = first; i <= last; i++) {
    for (const group of groups) bins.push({ x0: clean(i * step), x1: clean((i + 1) * step), group, count: counts.get(`${i}|${group}`) ?? 0 });
  }
  return { kind: 'bins', labels, groups, bins, stats };
}

/** The groups of a box or strip plot, sorted by median and cut to the limit. */
function medianGroups(rows: Row[], state: VizState) {
  const { x, y } = state.encoding;
  const all = [...groupRows(rows, (r) => (x ? cellText(r[x]) : ''))].map(([name, own]) => {
    const sorted = own.map((r) => r[y!] as number).sort((a, b) => a - b);
    return { name, sorted, value: quantile(sorted, 0.5) };
  });
  const groups = sortMarks(all, state.sort).slice(0, Math.min(state.limit ?? MAX_X, MAX_X));
  return { groups, hidden: all.length - groups.length, capped: all.length > groups.length && (state.limit ?? Infinity) > MAX_X };
}

function boxesView(state: VizState, spec: ChartSpec, rows: Row[]): ChartView {
  const { y } = state.encoding;
  const usable = rows.filter((r) => typeof r[y!] === 'number');
  const { groups, hidden, capped } = medianGroups(usable, state);
  const labels = makeLabels(state, spec, capped ? [`showing ${groups.length} of ${groups.length + hidden} groups`] : []);
  if (!groups.length) return empty(labels, `No rows have a value for ${y}. Pick another column or remove a filter.`);
  const boxes: BoxesView['boxes'] = groups.map(({ name, sorted }) => {
    const s = summarize(sorted);
    const reach = 1.5 * (s.q3 - s.q1);
    const inside = sorted.filter((v) => v >= s.q1 - reach && v <= s.q3 + reach);
    return {
      group: name, min: inside[0]!, q1: s.q1, median: s.median, q3: s.q3, max: inside[inside.length - 1]!, mean: s.mean, rows: sorted.length,
      outliers: evenSample(sorted.filter((v) => v < s.q1 - reach || v > s.q3 + reach), 200),
    };
  });
  return { kind: 'boxes', labels, boxes };
}

function hierarchyView(state: VizState, spec: ChartSpec, rows: Row[], profile: DatasetProfile): ChartView {
  const levels = state.encoding.levels!;
  const { y } = state.encoding;
  const collapsed = new Set(state.collapsed);
  const byValue = addsUp(state);
  // Areas and angles can't be negative.
  const usable = getChartDef(spec.id).areas && y && state.aggregate !== 'count' ? rows.filter((r) => typeof r[y] !== 'number' || (r[y] as number) >= 0) : rows;
  const notes = usable.length < rows.length ? [`${plural(rows.length - usable.length, 'row')} with a negative ${y} left out`] : [];
  if (y && !byValue) notes.push('shares are of rows');

  const total = { value: aggregateRows(usable, state.aggregate, y) ?? 0, rows: usable.length };
  const ratio = (value: number, own: number, of: { value: number; rows: number }) => (byValue ? (of.value ? value / of.value : 0) : own / of.rows);

  // `value` is given where it is already known, so that each node's rows are combined once.
  function build(own: Row[], name: string, path: string, depth: number, parent: { value: number; rows: number }, value = aggregateRows(own, state.aggregate, y) ?? 0): TreeNode {
    const node: TreeNode = {
      name, path, level: depth ? levels[depth - 1]! : null, depth, value, rows: own.length,
      share: ratio(value, own.length, total), shareOfParent: depth ? ratio(value, own.length, parent) : 1,
      collapsed: depth > 0 && depth < levels.length && collapsed.has(path), children: [], hiddenChildren: 0,
    };
    const next = levels[depth];
    if (!next) return node;
    const members = groupRows(own, (r) => cellText(r[next]));
    if (node.collapsed) return { ...node, hiddenChildren: members.size };
    const marks = sortMarks([...members].map(([child, childRows]) => ({ name: child, value: aggregateRows(childRows, state.aggregate, y) ?? 0, rows: childRows })), state.sort);
    const kept = marks.slice(0, state.limit ?? undefined);
    node.hiddenChildren = marks.length - kept.length;
    node.children = kept.map((m) => build(m.rows, m.name, path ? `${path} / ${m.name}` : m.name, depth + 1, node, m.value));
    return node;
  }

  const labels = (extra: string[] = []) => makeLabels(state, spec, [...notes, ...extra]);
  if (!usable.length) return empty(labels(), 'No rows are left to draw. Remove a filter.');
  const root = build(usable, 'All', '', 0, total);
  if (!root.share) root.share = 1;
  const folded = foldSmallest(root, byValue);
  return {
    kind: 'hierarchy',
    labels: labels(folded ? [`the smallest ${folded.toLocaleString('en-US')} nodes hidden`] : []),
    levels: levels.map((column) => ({ column, distinct: new Set(usable.map((r) => cellText(r[column]))).size })),
    root,
    measure: !y || state.aggregate === 'count' ? 'Rows' : upper(measureText(state)),
  } satisfies HierarchyView;
}

/** Hides the smallest nodes until at most MAX_NODES are left. Returns how many went. */
function foldSmallest(root: TreeNode, byValue: boolean): number {
  const all: { node: TreeNode; size: number }[] = [];
  const visit = (node: TreeNode) => {
    for (const child of node.children) {
      all.push({ node: child, size: byValue ? child.value : child.rows });
      visit(child);
    }
  };
  visit(root);
  if (all.length < MAX_NODES) return 0;
  // A parent is never smaller than its child, so with ties going to the shallower node the kept nodes stay connected.
  all.sort((a, b) => b.size - a.size || a.node.depth - b.node.depth);
  const kept = new Set(all.slice(0, MAX_NODES - 1).map((a) => a.node));
  let left = 0;
  const prune = (node: TreeNode) => {
    const children = node.children.filter((c) => kept.has(c));
    node.hiddenChildren += node.children.length - children.length;
    node.children = children;
    left += children.length;
    children.forEach(prune);
  };
  prune(root);
  return all.length - left;
}

function sequencesView(state: VizState, spec: ChartSpec, rows: Row[], profile: DatasetProfile): ChartView {
  const { root, events, left } = sequenceTree(state, rows);
  const typical = state.options.gap === 'mean' ? 'mean' : 'median';
  const notes = [plural(root.cases, 'case'), `distances are ${typical} times`];
  if (left) notes.push(`${plural(left, 'row')} without a case, event or time left out`);
  const labels = makeLabels(state, spec, notes);
  if (!root.cases) return empty(labels, 'No row has a case, an event and a time. Pick other columns or remove a filter.');
  return { kind: 'sequences', labels, events, root, clock: profile.columns.find((c) => c.name === state.encoding.time)?.type === 'date', typical };
}

// ---------- The public function ----------

function draw(state: VizState, rows: Row[], profile: DatasetProfile): ChartView {
  const spec = getChartSpec(state.chartType);
  const problem = validateState(state, profile);
  if (problem) return empty({ title: spec.name, subtitle: '' }, problem);
  const missing = spec.roles.filter((r) => r.required && !(r.role === 'levels' ? state.encoding.levels?.length : state.encoding[r.role]));
  if (missing.length) {
    const what = missing.map((r) => r.label).join(' and ');
    return empty(makeLabels(state, spec), `Pick a column for ${what} to draw this chart. ${missing[0]!.description}`);
  }
  const kept = filterRows(rows, state.filters, profile);
  if (!kept.length) {
    return empty(makeLabels(state, spec), 'No rows are left to draw.');
  }
  switch (spec.view) {
    case 'bins': return binsView(state, spec, kept);
    case 'boxes': return boxesView(state, spec, kept);
    case 'points': return pointsView(state, spec, kept, profile);
    case 'hierarchy': return hierarchyView(state, spec, kept, profile);
    case 'sequences': return sequencesView(state, spec, kept, profile);
    default: return seriesView(state, spec, kept, profile);
  }
}

export function computeView(state: VizState, rows: Row[], profile: DatasetProfile): ChartView {
  const spec = getChartSpec(state.chartType);
  let view: ChartView;
  try {
    view = draw(state, rows, profile);
    if (!isBlank(state, view)) return view;
    return empty(view.labels, blankReason(state, view, rows, profile));
  } catch {
    return empty({ title: spec.name, subtitle: '' }, NO_REASON);
  }
}
