import { CHART_DEFS, getChartDef, getChartSpec } from './charts';
import { facts, isAdditive, type Picks } from './charts/shared';
import { isSummable, isTime, isTimeline, isYear, trendTimes } from './columns';
import { defaultAggregate, fits, isOrdered, isTrend } from './fit';
import { hasNaturalOrder } from './stats';
import type { ChartSpec, ColumnProfile, DatasetProfile, Recommendation, RoleSpec, VizState } from './types';

// ---------- What each column looks useful for ----------

/** Row numbers and codes: numbers, but not amounts. */
const isId = (c: ColumnProfile): boolean => c.type === 'number' && (/(^|[\s_-])(id|index|code|zip|fips|rank)$/i.test(c.name) || /^#$/.test(c.name));
/** How well a column names groups, 0 to 1: a handful of values is best, and one or hundreds are useless. */
function groupScore(c: ColumnProfile, rowCount: number): number {
  if (c.distinct < 2 || c.type === 'number' || c.type === 'date') return 0;
  const size = c.distinct <= 12 ? 1 : c.distinct <= 25 ? 0.75 : c.distinct <= 50 ? 0.5 : 0.15;
  return size * (c.type === 'boolean' || c.distinct === 2 ? 0.8 : 1) * (c.count / Math.max(1, rowCount)) * (c.distinct > rowCount * 0.8 ? 0.4 : 1);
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

// ---------- Starting states ----------

export function defaultOptions(spec: ChartSpec): VizState['options'] {
  return Object.fromEntries(spec.options.map((o) => [o.key, o.default]));
}

export function defaultSort(spec: ChartSpec, x: ColumnProfile | undefined): VizState['sort'] {
  if (spec.view === 'hierarchy') return { by: 'value', order: 'desc' };
  const { grid, labelOrder } = getChartDef(spec.id);
  if (isTrend(spec) || grid || labelOrder || spec.view === 'bins' || !x || isOrdered(x) || hasNaturalOrder((x.top ?? []).map((t) => t.value))) return { by: 'label', order: 'asc' };
  return { by: 'value', order: 'desc' };
}

export function defaultLimit(spec: ChartSpec, encoding: VizState['encoding'], profile: DatasetProfile): number | null {
  if (!spec.supports.limit) return null;
  const column = (name?: string) => profile.columns.find((c) => c.name === name);
  const { limitAt } = getChartDef(spec.id);
  if (spec.view === 'hierarchy') {
    const widest = Math.max(0, ...(encoding.levels ?? []).map((l) => column(l)?.distinct ?? 0));
    const [most, keep] = limitAt ?? [50, 30];
    return widest > most ? keep : null;
  }
  const x = column(encoding.x);
  if (!x || isOrdered(x)) return null;
  const [most, keep] = limitAt ?? [30, 20];
  return x.distinct > most ? keep : null;
}

function defaultEncoding(spec: ChartSpec, profile: DatasetProfile): VizState['encoding'] {
  const { groups, numbers, amounts, times } = pick(profile);
  const def = getChartDef(spec.id);
  if (def.encode) return def.encode(profile);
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
    const chosen = (useful.length ? useful : fitting.length ? fitting : few).slice(0, def.startLevels ?? 2).sort((a, b) => a.distinct - b.distinct);
    if (chosen.length) encoding.levels = chosen.map((c) => c.name);
    // Counting rows is what makes a tree good at showing how columns relate.
    if (!def.startByCounting) encoding.y = choose(role('y'), ...measures);
  } else if (spec.view === 'bins') {
    encoding.x = choose(role('x'), ...numbers);
  } else if (def.pair) {
    encoding.x = choose(role('x'), ...numbers);
    encoding.y = choose(role('y'), ...numbers);
    encoding.size = choose(role('size'), ...numbers);
    encoding.color = choose(role('color'), ...groups.filter((c) => c.distinct <= 12));
  } else {
    const timeline = times.filter(isTimeline);
    if (def.slices) groups.sort((a, b) => Math.abs(a.distinct - 4) - Math.abs(b.distinct - 4));
    if (isTrend(spec)) encoding.x = choose(role('x'), ...trendTimes(times), ...numbers, ...groups);
    else if (def.grid && groups.length < 2) encoding.x = choose(role('x'), ...timeline, ...groups, ...times);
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

export function recommendCharts(profile: DatasetProfile): Recommendation[] {
  const picks = pick(profile);
  return CHART_DEFS.map((def) => {
    const { spec } = def;
    const [score, reason] = def.recommend(facts(def, profile, picks));
    return { chartType: spec.id, score: Math.round(score * 100) / 100, reason, state: defaultState(spec.id, profile) };
  }).sort((a, b) => b.score - a.score);
}
