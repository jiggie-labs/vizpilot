import { measureText } from './actions';
import { getChartDef, getChartSpec } from './charts';
import { isAdditive } from './charts/shared';
import { isYear } from './columns';
import { filterText } from './filters';
import { isOrdered, isTrend } from './fit';
import { sequenceLines } from './sequences';
import { clip, fmt, percent, plural, quantile } from './stats';
import type { BinsView, BoxesView, ChartView, DatasetProfile, HierarchyView, PointsView, SeriesView, TreeNode, VizState } from './types';
import { addsUp, isShares } from './view';

const MAX_CHARS = 2400;

/** Keeps whole lines up to the limit. */
function fit(lines: string[], max = MAX_CHARS): string {
  const out: string[] = [];
  let size = 0;
  for (const line of lines) {
    if (size + line.length + 1 > max - 30) {
      out.push('(more not shown)');
      break;
    }
    out.push(line);
    size += line.length + 1;
  }
  return out.join('\n');
}

/** Writes a column's numbers, with years as 1952 rather than 1,952. */
function writer(profile: DatasetProfile, column: string | undefined): (n: number) => string {
  const found = profile.columns.find((c) => c.name === column);
  return found && isYear(found) ? (n) => String(Math.round(n)) : fmt;
}

function seriesLines(state: VizState, view: SeriesView, profile: DatasetProfile): string[] {
  const shares = isShares(state);
  const num = shares ? percent : state.aggregate === 'count' || state.aggregate === 'distinct' ? fmt : writer(profile, state.encoding.y);
  const item = (name: string, value: number, extra = '') => `${clip(name || 'All')} ${num(value)}${extra}`;
  const spec = getChartSpec(state.chartType);
  const lines: string[] = [];
  const grouped = view.groups.length > 1 || view.groups[0] !== '';
  const additive = addsUp(state) && !shares;
  const total = view.points.reduce((a, p) => a + p.value, 0);
  const rows = view.points.reduce((a, p) => a + p.rows, 0);
  const xLabel = state.encoding.x!;
  const ordered = isOrdered(profile.columns.find((c) => c.name === xLabel));
  lines.push(`Shown: ${plural(view.x.length, `value`)} of ${xLabel}${grouped ? ` and ${plural(view.groups.length, 'group')} of ${state.encoding.color}` : ''}, from ${plural(rows, 'row')}.${view.hidden ? ` ${plural(view.hidden, 'more value')} cut off by the limit.` : ''}`);
  if (additive) lines.push(`Total of what is shown: ${fmt(total)}.`);
  const share = (v: number) => (additive && total > 0 ? ` (${percent(v / total)})` : '');

  if (isTrend(spec) && ordered) {
    const at = (p: SeriesView['points'][number]) => `${num(p.value)} (${p.x})`;
    // One line per group; view.x may be sorted by value, so put the points back in axis order.
    const order = (a: string, b: string) => (view.xType === 'number' ? Number(a) - Number(b) : a < b ? -1 : 1);
    for (const g of view.groups.slice(0, 10)) {
      const own = view.points.filter((p) => p.group === g).sort((a, b) => order(a.x, b.x));
      const first = own[0];
      const last = own[own.length - 1];
      if (!first || !last) continue;
      const high = own.reduce((a, p) => (p.value > a.value ? p : a));
      const low = own.reduce((a, p) => (p.value < a.value ? p : a));
      const change = last.value - first.value;
      const relative = first.value > 0 && !shares ? ` (${change >= 0 ? '+' : ''}${percent(change / first.value)})` : '';
      lines.push(`${g ? `${clip(g)}: s` : 'S'}tarts at ${at(first)}, ends at ${at(last)}, change ${change >= 0 ? '+' : ''}${num(change)}${relative}. Highest ${at(high)}, lowest ${at(low)}.`);
    }
    if (view.groups.length > 10) lines.push(`And ${view.groups.length - 10} more groups.`);
    return lines;
  }

  const ranked = [...view.points].sort((a, b) => b.value - a.value);
  const name = (p: SeriesView['points'][number]) => (grouped ? `${clip(p.x)} / ${clip(p.group)}` : p.x);
  const top = ranked.slice(0, 8);
  const bottom = ranked.slice(Math.max(8, ranked.length - 4)).reverse();
  if (grouped && additive) {
    const totals = (key: 'x' | 'group', names: string[]) => {
      const sums = new Map(names.map((n) => [n, 0]));
      for (const p of view.points) sums.set(p[key], (sums.get(p[key]) ?? 0) + p.value);
      return [...sums].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([n, v]) => item(n, v, share(v))).join('; ');
    };
    lines.push(`Largest ${xLabel} totals: ${totals('x', view.x)}.`, `Largest ${state.encoding.color} totals: ${totals('group', view.groups)}.`);
  }
  lines.push(`${ranked.length > 8 ? 'Largest marks' : 'Marks, largest first'}: ${top.map((p) => item(name(p), p.value, share(p.value))).join('; ')}.`);
  if (bottom.length) lines.push(`Smallest marks: ${bottom.map((p) => item(name(p), p.value)).join('; ')}.`);
  if (grouped) {
    const blank = view.x.length * view.groups.length - view.points.length;
    if (blank) lines.push(`${plural(blank, 'combination')} of ${xLabel} and ${state.encoding.color} ${blank === 1 ? 'has' : 'have'} no rows.`);
  }
  lines.push(`Drawn in this order: ${view.x.slice(0, 12).map((x) => clip(x, 25)).join(', ')}${view.x.length > 12 ? ', ...' : ''}.`);
  return lines;
}

function pointsLines(state: VizState, view: PointsView, profile: DatasetProfile): string[] {
  const { x, y, size } = state.encoding;
  const [fx, fy, fs] = [writer(profile, x), writer(profile, y), writer(profile, size)];
  const { lanes } = getChartDef(state.chartType);
  const lines = [`${plural(view.total, 'row')}${view.points.length < view.total ? `, ${fmt(view.points.length)} of them drawn as an even sample` : ''}.`];
  const range = (values: number[], write: (n: number) => string) => `${write(values.reduce((a, b) => Math.min(a, b)))} to ${write(values.reduce((a, b) => Math.max(a, b)))}`;
  const label = (p: PointsView['points'][number]) => `${clip(p.label || 'a row')} (${lanes ? '' : `${x} ${fx(p.x)}, `}${y} ${fy(p.y)}${p.size !== null ? `, ${size} ${fs(p.size)}` : ''})`;
  if (!lanes) {
    lines.push(`${x} runs from ${range(view.points.map((p) => p.x), fx)}; ${y} from ${range(view.points.map((p) => p.y), fy)}.`);
    const r = view.correlation;
    if (r !== null) {
      const strength = Math.abs(r) < 0.1 ? 'almost no straight-line link' : `${Math.abs(r) < 0.3 ? 'a weak' : Math.abs(r) < 0.6 ? 'a moderate' : 'a strong'} ${r > 0 ? 'positive' : 'negative'} link`;
      lines.push(`Correlation between ${x} and ${y}: r = ${r.toFixed(2)}, ${strength}. This doesn't show that one causes the other.`);
    }
  } else lines.push(`${y} runs from ${range(view.points.map((p) => p.y), fy)}.`);
  const byY = [...view.points].sort((a, b) => b.y - a.y);
  lines.push(`Highest: ${byY.slice(0, 4).map(label).join('; ')}.`);
  if (byY.length > 4) lines.push(`Lowest: ${byY.slice(-Math.min(4, byY.length - 4)).reverse().map(label).join('; ')}.`);
  if (size) lines.push(`Biggest bubbles: ${[...view.points].sort((a, b) => (b.size ?? 0) - (a.size ?? 0)).slice(0, 4).map(label).join('; ')}.`);
  if (view.groups.length > 1) {
    const groups = view.groups.slice(0, 10).map((g) => {
      const own = view.points.filter((p) => p.group === g).map((p) => p.y).sort((a, b) => a - b);
      return own.length ? `${clip(g)} ${plural(own.length, 'dot')}, median ${y} ${fy(quantile(own, 0.5))}` : `${clip(g)} not drawn`;
    });
    lines.push(`Groups (${view.groups.length}): ${groups.join('; ')}.`);
  }
  return lines;
}

function binsLines(state: VizState, view: BinsView, profile: DatasetProfile): string[] {
  const num = writer(profile, state.encoding.x);
  const s = view.stats;
  const total = view.bins.reduce((a, b) => a + b.count, 0);
  const merged = new Map<string, number>();
  for (const b of view.bins) {
    const name = `${num(b.x0)} to ${num(b.x1)}`;
    merged.set(name, (merged.get(name) ?? 0) + b.count);
  }
  const lines = [`${plural(total, 'row')} in ${plural(merged.size, 'range')}.`];
  if (s) {
    lines.push(`${state.encoding.x}: minimum ${num(s.min)}, first quartile ${num(s.q1)}, median ${num(s.median)}, mean ${num(s.mean)}, third quartile ${num(s.q3)}, maximum ${num(s.max)}.`);
    const gap = s.q3 > s.q1 ? (s.mean - s.median) / (s.q3 - s.q1) : 0;
    if (Math.abs(gap) > 0.15) lines.push(`The mean is well ${gap > 0 ? 'above' : 'below'} the median, so there is a tail of ${gap > 0 ? 'high' : 'low'} values.`);
  }
  const fullest = [...merged].filter(([, n]) => n).sort((a, b) => b[1] - a[1]).slice(0, 5);
  lines.push(`Fullest ranges: ${fullest.map(([name, n]) => `${name} has ${fmt(n)} (${percent(n / total)})`).join('; ')}.`);
  if (view.groups.length > 1) {
    lines.push(`Groups: ${view.groups.slice(0, 10).map((g) => `${clip(g)} ${plural(view.bins.reduce((a, b) => a + (b.group === g ? b.count : 0), 0), 'row')}`).join('; ')}.`);
  }
  return lines;
}

function boxesLines(state: VizState, view: BoxesView, profile: DatasetProfile): string[] {
  const { x, y } = state.encoding;
  const num = writer(profile, y);
  const byMedian = [...view.boxes].sort((a, b) => b.median - a.median);
  const picked = byMedian.length > 12 ? [...byMedian.slice(0, 7), ...byMedian.slice(-4)] : byMedian;
  return [
    `${plural(view.boxes.length, 'box', 'boxes')} of ${y}${x ? `, one for each ${x}` : ''}, from ${plural(view.boxes.reduce((a, b) => a + b.rows, 0), 'row')}. By median, highest first${picked.length < byMedian.length ? ' (the middle ones are left out)' : ''}:`,
    ...picked.map((b) => `- ${clip(b.group || 'All')}: median ${num(b.median)}, middle half ${num(b.q1)} to ${num(b.q3)}, whiskers ${num(b.min)} to ${num(b.max)}, mean ${num(b.mean)}, ${plural(b.rows, 'row')}, ${plural(b.outliers.length, 'outlier')}`),
  ];
}

function hierarchyLines(state: VizState, view: HierarchyView): string[] {
  const { root } = view;
  const isRows = view.measure === 'Rows';
  let nodes = 0;
  let folded = 0;
  const walk = (n: TreeNode) => {
    nodes++;
    if (n.collapsed) folded++;
    n.children.forEach(walk);
  };
  walk(root);
  const about = (n: TreeNode) => `${clip(n.name)}: ${isRows ? plural(n.rows, 'row') : `${fmt(n.value)} from ${plural(n.rows, 'row')}`}`;
  const lines = [
    `Levels, outermost first: ${view.levels.map((l) => `${l.column} (${plural(l.distinct, 'value')})`).join(' > ')}.`,
    `The root is ${isRows ? plural(root.rows, 'row') : `${view.measure} ${fmt(root.value)} from ${plural(root.rows, 'row')}`}. ${plural(nodes - 1, 'node')} drawn${folded ? `, ${plural(folded, 'node')} folded` : ''}.`,
  ];
  if (!addsUp(state)) lines.push('Shares below are of rows, because this measure doesn’t add up.');
  lines.push('Largest branches:');
  const largest = (n: TreeNode, count: number) => [...n.children].sort((a, b) => b.share - a.share).slice(0, count);
  const hiddenNote = (n: TreeNode) => (n.hiddenChildren ? `, ${n.hiddenChildren} not drawn` : '');
  for (const a of largest(root, 7)) {
    lines.push(`- ${about(a)}, ${percent(a.share)} of all${a.collapsed ? `, folded with ${plural(a.hiddenChildren, 'child', 'children')}` : ''}`);
    const kids = largest(a, 4).map((b) => {
      const inner = largest(b, 2).map((c) => `${clip(c.name, 25)} ${percent(c.shareOfParent)}`).join(', ');
      return `${clip(b.name, 30)} ${percent(b.shareOfParent)}${inner ? ` [${inner}]` : ''}`;
    });
    if (kids.length) lines.push(`  ${plural(a.children.length, `value`)} of ${a.children[0]!.level} inside${hiddenNote(a)}: ${kids.join('; ')}`);
  }
  if (root.children.length > 7 || root.hiddenChildren) lines.push(`${plural(root.children.length, 'first-level node')} drawn${hiddenNote(root)}.`);
  return lines;
}

export function describeView(state: VizState, view: ChartView, profile: DatasetProfile): string {
  const def = getChartDef(state.chartType);
  const { spec } = def;
  const head = [`${spec.name}: "${clip(view.labels.title, 160)}"${view.labels.subtitle ? ` (${clip(view.labels.subtitle, 240)})` : ''}`];
  if (view.kind === 'empty') return fit([...head, `Nothing is drawn. ${clip(view.message, 600)}`]);
  const { x, y, color, size } = view.labels;
  // A grid's groups run down the side, and its colour is the measure.
  const [vertical, ink] = def.grid ? [color, y] : [y, color];
  const axes = [x && `horizontal: ${x}`, vertical && view.kind !== 'hierarchy' && `vertical: ${vertical}`, ink && `colour: ${ink}`, size && `size: ${size}`].filter(Boolean);
  if (axes.length && !def.noAxes) head.push(`Axes: ${clip(axes.join('; '), 240)}.`);
  const body = view.kind === 'series' ? seriesLines(state, view, profile)
    : view.kind === 'points' ? pointsLines(state, view, profile)
      : view.kind === 'bins' ? binsLines(state, view, profile)
        : view.kind === 'boxes' ? boxesLines(state, view, profile)
          : view.kind === 'sequences' ? sequenceLines(view, clip, percent)
            : hierarchyLines(state, view);
  if (isAdditive(spec) && !def.rowShares && !addsUp(state)) {
    head.push(`Caution: this chart shows parts of a whole, but a ${state.aggregate} doesn't add up to one. Sum or count would be meaningful.`);
  }
  return fit([...head, ...body]);
}

export function describeState(state: VizState, profile: DatasetProfile): string {
  const spec = getChartSpec(state.chartType);
  const type = (name: string) => profile.columns.find((c) => c.name === name)?.type ?? 'unknown';
  const lines = [`Chart type: ${spec.id} (${spec.name})`];
  for (const r of spec.roles) {
    const value = state.encoding[r.role];
    const shown = Array.isArray(value) ? value.map((v, i) => `${i}: ${v}`).join(', ') : value && `${value} (${type(value)})`;
    lines.push(`${r.role} (${r.label}): ${shown || (r.role === 'y' && !r.required ? 'empty, so rows are counted' : r.required ? 'empty, but required' : 'empty')}`);
  }
  if (spec.supports.aggregate) lines.push(`Aggregate: ${state.aggregate} (shows the ${measureText(state)})`);
  if (spec.supports.sort) lines.push(`Sort: ${state.sort.by === 'none' ? 'none, in the order of the data' : `by ${state.sort.by}, ${state.sort.order}`}`);
  if (spec.supports.limit) lines.push(`Limit: ${state.limit === null ? 'none' : `${state.limit}${spec.view === 'hierarchy' ? ' children for each node' : ''}`}`);
  lines.push(`Filters: ${state.filters.length ? state.filters.map(filterText).join('; ') : 'none'}`);
  if (spec.options.length) lines.push(`Options: ${spec.options.map((o) => `${o.key} = ${state.options[o.key] ?? o.default}`).join(', ')}`);
  if (state.collapsed.length) lines.push(`Folded nodes: ${state.collapsed.slice(0, 10).map((p) => clip(p, 80)).join('; ')}${state.collapsed.length > 10 ? ` and ${state.collapsed.length - 10} more` : ''}`);
  return lines.join('\n');
}

export function describeProfile(profile: DatasetProfile): string {
  const lines = profile.columns.map((c) => {
    const parts = [plural(c.distinct, 'distinct value')];
    const num = isYear(c) ? (n: number) => String(Math.round(n)) : fmt;
    if (c.numeric) parts.push(`${num(c.numeric.min)} to ${num(c.numeric.max)}, median ${num(c.numeric.median)}, mean ${num(c.numeric.mean)}`);
    else if (c.dateRange) parts.push(`${c.dateRange.min} to ${c.dateRange.max}`);
    else if (c.top?.length) {
      const all = c.distinct <= c.top.length;
      parts.push(c.top[0]!.count === 1 ? `such as ${c.sample.slice(0, 4).map((s) => clip(s, 30)).join(', ')}` : `${all ? 'values' : 'most common'}: ${c.top.slice(0, all ? 10 : 5).map((t) => `${clip(t.value, 30)} (${fmt(t.count)})`).join(', ')}`);
    }
    if (c.missing) parts.push(`${fmt(c.missing)} missing`);
    return `- ${c.name} [${c.type}]: ${parts.join('; ')}`;
  });
  return [`${plural(profile.rowCount, 'row')}, ${plural(profile.columns.length, 'column')}:`, ...lines].join('\n');
}

export function describeChartType(id: string): string {
  const spec = getChartSpec(id);
  const bullets = (title: string, items: string[]) => (items.length ? [`${title}:`, ...items.map((i) => `- ${i}`)] : []);
  const actions = [
    spec.supports.groupBy && (spec.view === 'hierarchy' ? 'group_by adds a column as the last level' : 'group_by splits the marks by a column'),
    spec.view === 'hierarchy' && 'set_levels, add_level, move_level and remove_level choose and order the nested columns',
    spec.view === 'hierarchy' && 'toggle_node folds or unfolds a node by its path, and expand_all unfolds everything',
    spec.supports.aggregate && 'set_aggregate chooses how rows are combined',
    spec.supports.sort && 'set_sort orders the marks',
    spec.supports.limit && (spec.view === 'hierarchy' ? 'set_limit keeps the top N children of each node' : 'set_limit keeps the first N marks after sorting'),
    'set_encoding sets a role, and add_filter keeps only matching rows',
    spec.options.length > 0 && 'set_option changes an option below',
  ].filter((a): a is string => !!a);
  return [
    `${spec.name} (${spec.id}), ${spec.family}. ${spec.summary}`,
    ...bullets('How to read it', spec.guide.howToRead),
    ...bullets('Good for', spec.guide.goodFor),
    ...bullets('Not good for', spec.guide.notGoodFor),
    ...bullets('Recipes', spec.guide.recipes.map((r) => `${r.goal}: ${r.how}`)),
    ...bullets('Roles', spec.roles.map((r) => `${r.role} = ${r.label} (${r.required ? 'required' : 'optional'}; ${r.accepts.join(', ')}). ${r.description}`)),
    ...bullets('Options', spec.options.map((o) => `${o.key}: ${o.kind === 'select' ? o.choices!.map((c) => c.value).join(' | ') : o.kind === 'number' ? `${o.min} to ${o.max}` : 'true | false'}, default ${o.default}. ${o.description}`)),
    ...bullets('Actions that change it', actions),
    ...bullets('On the chart', spec.guide.interactions),
  ].join('\n');
}
