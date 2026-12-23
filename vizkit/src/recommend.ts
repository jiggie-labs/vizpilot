import { CHART_SPECS, getChartSpec } from './charts';
import { defaultAggregate, fits, isAdditive, isOrdered, isSummable, isTrend, isYear } from './fit';
import { hasNaturalOrder } from './stats';
import type { ChartSpec, ColumnProfile, DatasetProfile, Recommendation, RoleSpec, VizState } from './types';

// ---------- What each column looks useful for ----------

/** Row numbers and codes: numbers, but not amounts. */
const isId = (c: ColumnProfile): boolean => c.type === 'number' && (/(^|[\s_-])(id|index|code|zip|fips|rank)$/i.test(c.name) || /^#$/.test(c.name));
const isTime = (c: ColumnProfile): boolean => c.type === 'date' || isYear(c);
/** A date, or a plain "Year", rather than a fact about each row such as "Independence Year". */
const isTimeline = (c: ColumnProfile): boolean => c.distinct >= 5 && (c.type === 'date' || /^\s*(year|yr)\s*$/i.test(c.name));

/** How well a column names groups, 0 to 1: a handful of values is best, and one or hundreds are useless. */
function groupScore(c: ColumnProfile, rowCount: number): number {
  if (c.distinct < 2 || c.type === 'number' || c.type === 'date') return 0;
  const size = c.distinct <= 12 ? 1 : c.distinct <= 25 ? 0.75 : c.distinct <= 50 ? 0.5 : 0.15;
  return size * (c.type === 'boolean' || c.distinct === 2 ? 0.8 : 1) * (c.count / Math.max(1, rowCount)) * (c.distinct > rowCount * 0.8 ? 0.4 : 1);
}

interface Picks {
  /** Columns that name groups, best first. */
  groups: ColumnProfile[];
  /** Amounts, in file order, with years and ids last. */
  numbers: ColumnProfile[];
  amounts: ColumnProfile[];
  times: ColumnProfile[];
}

function pick(profile: DatasetProfile): Picks {
  const filled = profile.columns.filter((c) => c.count > 0);
  const groups = filled.map((c) => ({ c, s: groupScore(c, profile.rowCount) })).filter((g) => g.s > 0).sort((a, b) => b.s - a.s).map((g) => g.c);
  const allNumbers = filled.filter((c) => c.type === 'number' && c.distinct > 1);
  const amounts = allNumbers.filter((c) => !isYear(c) && !isId(c));
  const times = filled.filter((c) => isTime(c) && c.distinct > 1)
    .sort((a, b) => Number(isTimeline(b)) - Number(isTimeline(a)) || Number(b.type === 'date') - Number(a.type === 'date'));
  return { groups, amounts, numbers: [...amounts, ...allNumbers.filter((c) => !amounts.includes(c))], times };
}

/** Time columns as a line or area axis wants them: dates first, then year numbers. */
const trendTimes = (times: ColumnProfile[]): ColumnProfile[] =>
  [...times].sort((a, b) => Number(b.type === 'date') - Number(a.type === 'date') || Number(isTimeline(b)) - Number(isTimeline(a)));

// ---------- Starting states ----------

export function defaultOptions(spec: ChartSpec): VizState['options'] {
  return Object.fromEntries(spec.options.map((o) => [o.key, o.default]));
}

export function defaultSort(spec: ChartSpec, x: ColumnProfile | undefined): VizState['sort'] {
  if (spec.view === 'hierarchy') return { by: 'value', order: 'desc' };
  if (isTrend(spec) || spec.id === 'heatmap' || spec.id === 'radar' || spec.view === 'bins' || !x || isOrdered(x) || hasNaturalOrder((x.top ?? []).map((t) => t.value))) return { by: 'label', order: 'asc' };
  return { by: 'value', order: 'desc' };
}

export function defaultLimit(spec: ChartSpec, encoding: VizState['encoding'], profile: DatasetProfile): number | null {
  if (!spec.supports.limit) return null;
  const column = (name?: string) => profile.columns.find((c) => c.name === name);
  if (spec.view === 'hierarchy') {
    const widest = Math.max(0, ...(encoding.levels ?? []).map((l) => column(l)?.distinct ?? 0));
    return spec.id === 'treelike' ? (widest > 12 ? 12 : null) : widest > 50 ? 30 : null;
  }
  const x = column(encoding.x);
  if (!x || isOrdered(x)) return null;
  const [most, keep] = spec.id === 'pie' || spec.id === 'donut' ? [8, 6] : spec.id === 'radar' ? [12, 8] : spec.id === 'heatmap' ? [50, 30] : [30, 20];
  return x.distinct > most ? keep : null;
}

function defaultEncoding(spec: ChartSpec, profile: DatasetProfile): VizState['encoding'] {
  const { groups, numbers, amounts, times } = pick(profile);
  const used = new Set<string>();
  const choose = (role: RoleSpec | undefined, ...candidates: (ColumnProfile | undefined)[]): string | undefined => {
    const found = role && candidates.find((c) => c && !used.has(c.name) && fits(spec, role, c));
    if (found) used.add(found.name);
    return found?.name;
  };
  const role = (name: string) => spec.roles.find((r) => r.role === name);
  const anyColumn = profile.columns.filter((c) => c.count > 0);
  const encoding: VizState['encoding'] = {};
  // Parts of a whole need an amount that adds up. Without one, counting rows is the honest start.
  const measures = isAdditive(spec) ? amounts.filter(isSummable) : amounts;

  if (spec.view === 'hierarchy') {
    const fitting = groups.filter((c) => fits(spec, role('levels')!, c));
    const few = anyColumn.filter((c) => c.type === 'number' && c.distinct > 1 && c.distinct <= 12 && fits(spec, role('levels')!, c));
    const useful = fitting.filter((c) => c.distinct <= 50);
    // Broad columns first, so the tree narrows as it goes right.
    const chosen = (useful.length ? useful : fitting.length ? fitting : few).slice(0, spec.id === 'treelike' ? 3 : 2).sort((a, b) => a.distinct - b.distinct);
    if (chosen.length) encoding.levels = chosen.map((c) => c.name);
    // Treelike starts by counting rows, which is what makes it good at showing how columns relate.
    if (spec.id !== 'treelike') encoding.y = choose(role('y'), ...measures);
  } else if (spec.view === 'bins') {
    encoding.x = choose(role('x'), ...numbers);
  } else if (spec.id === 'scatter' || spec.id === 'bubble') {
    encoding.x = choose(role('x'), ...numbers);
    encoding.y = choose(role('y'), ...numbers);
    encoding.size = choose(role('size'), ...numbers);
    encoding.color = choose(role('color'), ...groups.filter((c) => c.distinct <= 12));
  } else {
    const timeline = times.filter(isTimeline);
    if (spec.id === 'pie' || spec.id === 'donut') groups.sort((a, b) => Math.abs(a.distinct - 4) - Math.abs(b.distinct - 4));
    if (isTrend(spec)) encoding.x = choose(role('x'), ...trendTimes(times), ...numbers, ...groups);
    else if (spec.id === 'heatmap' && groups.length < 2) encoding.x = choose(role('x'), ...timeline, ...groups, ...times);
    else encoding.x = choose(role('x'), ...groups, ...times, ...(role('x')?.required ? anyColumn.filter((c) => c.type !== 'number' || c.distinct <= 50) : []));
    if (role('color')?.required) encoding.color = choose(role('color'), ...groups, ...anyColumn.filter((c) => c.distinct <= 50 && c.distinct > 1));
    encoding.y = choose(role('y'), ...(role('y')?.required ? numbers : measures));
  }
  for (const key of Object.keys(encoding) as (keyof typeof encoding)[]) if (encoding[key] === undefined) delete encoding[key];
  return encoding;
}

export function defaultState(chartType: string, profile: DatasetProfile): VizState {
  const spec = getChartSpec(chartType);
  const encoding = defaultEncoding(spec, profile);
  const column = (name?: string) => profile.columns.find((c) => c.name === name);
  return {
    chartType,
    encoding,
    aggregate: defaultAggregate(spec, column(encoding.y)),
    sort: defaultSort(spec, column(encoding.x)),
    filters: [],
    limit: defaultLimit(spec, encoding, profile),
    options: defaultOptions(spec),
    collapsed: [],
  };
}

// ---------- Recommendations ----------

type Verdict = [score: number, reason: string];

function judge(id: string, profile: DatasetProfile, p: Picks): Verdict {
  const rows = profile.rowCount;
  const usable = p.groups.filter((c) => c.distinct <= 50);
  const g = usable[0];
  const g2 = usable[1];
  const names = p.groups[0];
  const n = p.amounts[0] ?? p.numbers[0];
  const additive = isAdditive(getChartSpec(id));
  const amount = additive ? p.amounts.find(isSummable) : p.amounts[0];
  const t = isTrend(getChartSpec(id)) ? trendTimes(p.times)[0] : p.times[0];
  // Without a date or a year, any number can still be the axis of a line, though it is seldom a good one.
  const noTime = (score: number): Verdict => [score, `There is no date or year column. ${p.numbers[0]!.name} could be the horizontal axis, but a line only makes sense along values that follow on from each other${p.numbers.length >= 2 ? ', and a scatter plot is usually better for two numbers' : ''}.`];
  const values = (c: ColumnProfile) => `${c.name}, ${c.distinct} values`;
  const quoted = (c: ColumnProfile) => c.name;
  const noGroup = 'Needs a category column, such as a type, a place or a yes/no answer.';
  const twoGroups = (score: number, use: string): Verdict => {
    if (!g || !g2) return [0, `Needs two category columns${g ? `, and only ${g.name} fits` : ''}.`];
    const crowded = Math.max(g.distinct, g2.distinct) > 12 && id !== 'heatmap';
    return [crowded ? score * 0.6 : score, `You have two category columns (${values(g)}; ${values(g2)})${amount ? ` and a number (${amount.name})` : ''}. ${use}${crowded ? ' With this many values it may look crowded.' : ''}`];
  };

  switch (id) {
    case 'bar': case 'lollipop': {
      const c = g ?? names ?? t;
      if (!c) return [0, noGroup];
      const base = id === 'bar' ? 0.8 : 0.6;
      return [(g ? base : base * 0.6) + (amount ? 0.05 : 0), `You have ${isTime(c) ? 'a date or year column' : 'a category column'} (${values(c)})${amount ? ` and a number (${amount.name})` : ', and can count the rows for each'}.`];
    }
    case 'grouped_bar': return twoGroups(0.65, 'Side-by-side bars compare one inside the other.');
    case 'stacked_bar': return twoGroups(0.62, 'Stacks show each total and what it is made of.');
    case 'heatmap':
      if ((!g || !g2) && g && t) return [0.5, `You have a category column (${values(g)}) and ${t.name} to cross in a grid.`];
      return twoGroups(0.58, 'A grid shows which combinations stand out.');
    case 'line': case 'area': {
      const base = id === 'line' ? 0.9 : 0.6;
      if (!t) return p.numbers.length ? noTime(id === 'line' ? 0.2 : 0.15) : [0, 'Needs a date or number column for the horizontal axis.'];
      if (!isTimeline(t)) return [base * 0.45, `${t.name} can be the horizontal axis, but it ${t.distinct < 5 ? `only has ${t.distinct} values` : 'describes each row rather than tracking change over time'}.`];
      return [amount ? base : base * 0.75, `You have dates or years (${t.name}) ${amount ? `and a number (${amount.name}) to follow over time` : 'and can count rows over time'}.`];
    }
    case 'multi_line': case 'stacked_area': {
      const marks = id === 'multi_line' ? 'lines' : 'bands';
      if (!t && !p.numbers.length) return [0, 'Needs a date or number column for the horizontal axis.'];
      if (!g) return [0, `Needs a category column to split ${t ? t.name : 'the data'} into ${marks}.`];
      if (!t) return noTime(id === 'multi_line' ? 0.12 : 0.1);
      const repeated = rows / t.distinct >= 2;
      const base = (id === 'multi_line' ? 0.94 : 0.6) * (isTimeline(t) ? 1 : 0.45) * (repeated ? 1 : 0.4) * (g.distinct <= 12 ? 1 : 0.85) * (amount ? 1 : 0.8);
      return [base, `You have ${t.name} along the axis${amount ? `, a number (${amount.name})` : ''} and a category column (${values(g)}) for the ${id === 'multi_line' ? 'lines' : 'bands'}.${repeated ? '' : ' Most dates have only one row, so the groups will be patchy.'}`];
    }
    case 'pie': case 'donut': {
      const c = [...usable].sort((a, b) => Math.abs(a.distinct - 4) - Math.abs(b.distinct - 4))[0];
      if (!c) return [0, noGroup];
      const score = (c.distinct <= 6 ? 0.55 : c.distinct <= 8 ? 0.4 : 0.15) - (id === 'donut' ? 0.02 : 0);
      return [score, c.distinct <= 8 ? `${c.name} has only ${c.distinct} values, few enough to show as shares of a whole.` : `${c.name} has ${c.distinct} values, which is a lot of slices. The smallest would be combined.`];
    }
    case 'histogram':
      return n ? [amount ? 0.68 : 0.3, `You have a number column (${n.name}) whose spread you can look at.`] : [0, 'Needs a number column.'];
    case 'box': case 'strip': {
      if (!n) return [0, 'Needs a number column.'];
      if (!g) return [0.3, `You have a number (${n.name}), but no category column to compare groups with.`];
      const each = Math.round(rows / g.distinct);
      const score = id === 'box' ? (each >= 5 ? 0.66 : 0.25) : (rows <= 500 ? 0.56 : 0.35);
      return [amount ? score : score * 0.4, `You can compare the spread of ${n.name} between the ${g.distinct} values of ${g.name}, with about ${each} row${each === 1 ? '' : 's'} each.`];
    }
    case 'scatter': {
      const [a, b] = p.amounts;
      if (a && b) return [0.78, `You have at least two numbers (${quoted(a)} and ${quoted(b)}) to compare row by row.`];
      return p.numbers.length >= 2 ? [0.3, `You have two number columns (${p.numbers[0]!.name} and ${p.numbers[1]!.name}), but one is a year or a code.`] : [0, `Needs two number columns${n ? `, and there is only ${n.name}` : ''}.`];
    }
    case 'bubble': {
      const three = p.amounts.slice(0, 3);
      if (three.length === 3) return [rows <= 250 ? 0.62 : 0.4, `You have three numbers (${three.map(quoted).join(', ')}) for position and size.${rows > 250 ? ' With this many rows, filter first.' : ''}`];
      return p.numbers.length >= 3 ? [0.2, 'You have three number columns, but some are years or codes.'] : [0, 'Needs three number columns: two for position and one for size.'];
    }
    case 'treemap': case 'sunburst': {
      const c = g ?? names;
      if (!c) return [0, noGroup];
      const less = id === 'sunburst' ? 0.08 : 0;
      return g && g2 ? [0.57 - less, `You have category columns to nest (${g.name} and ${g2.name})${amount ? ` and a number (${amount.name}) to size them by` : ''}.`] : [0.35 - less, `You have only one category column (${values(c)}) to split by, so there is nothing to nest.`];
    }
    case 'radar':
      if (!g) return [0, noGroup];
      return g.distinct >= 3 && g.distinct <= 10 ? [0.3, `${g.name} has ${g.distinct} values, which fit around a circle, but bars are usually easier to read.`] : [0.1, `${g.name} has ${g.distinct} values. A radar chart reads best with 3 to 10.`];
    case 'treelike': {
      if (usable.length >= 2) return [usable.length >= 3 ? 0.88 : 0.74, `You have ${usable.length} category columns (${usable.slice(0, 3).map(quoted).join(', ')}${usable.length > 3 ? ' and more' : ''}) to nest, to see how their values combine.`];
      if (p.groups.length) return [0.25, `Only one category column (${values(p.groups[0]!)}) suits a tree. It shines with two or more.`];
      return [0, noGroup];
    }
    default: return [0.1, 'This chart may work with your data.'];
  }
}

export function recommendCharts(profile: DatasetProfile): Recommendation[] {
  const picks = pick(profile);
  return CHART_SPECS.map((spec) => {
    const [score, reason] = judge(spec.id, profile, picks);
    return { chartType: spec.id, score: Math.round(score * 100) / 100, reason, state: defaultState(spec.id, profile) };
  }).sort((a, b) => b.score - a.score);
}
