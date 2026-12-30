import { findChartId, getChartDef, getChartSpec } from './charts';
import { filterText, normalizeFilter, replaces } from './filters';
import { chartPhrase, columnProblem, defaultAggregate, findColumn, findRole, fits, isOrdered, isTrend, list, MAX_LEVELS } from './fit';
import { defaultLimit, defaultOptions, defaultSort, defaultState } from './recommend';
import { VizError, type ActionResult, type Aggregate, type ChartSpec, type DatasetProfile, type Role, type VizAction, type VizState } from './types';

export const AGGREGATES: Aggregate[] = ['count', 'sum', 'mean', 'median', 'min', 'max', 'distinct'];
export const SORTS = ['value', 'label', 'none'] as const;

/**
 * How much a chart can carry. Every filter is another test of every row, and every step of the history keeps a whole copy of
 * the settings, so both are bounded. A chart already past a limit still opens, and can always be made smaller.
 */
export const MAX_FILTERS = 50;
export const MAX_FILTER_VALUES = 500;
export const MAX_FILTER_TEXT = 5_000;
export const MAX_FOLDED = 500;
export const MAX_FOLDED_TEXT = 5_000;
/** The actions of one step, written out. The history keeps them as they were asked for. */
export const MAX_ACTIONS_TEXT = 8_000;

/** True when a list has grown, and is past what a chart may have. */
function tooMuch(next: unknown[], now: unknown[], count: number, text: number): boolean {
  const size = (list: unknown[]) => JSON.stringify(list).length;
  return (next.length > count && next.length > now.length) || (size(next) > text && size(next) > size(now));
}

type Encoding = VizState['encoding'];

const AGGREGATE_WORDS: Record<Aggregate, string> = {
  count: 'count', sum: 'sum', mean: 'mean', median: 'median', min: 'minimum', max: 'maximum', distinct: 'number of different values',
};
/** "mean of GNP", "number of rows". */
export function measureText(state: VizState): string {
  const { y } = state.encoding;
  return !y || state.aggregate === 'count' ? 'number of rows' : `${AGGREGATE_WORDS[state.aggregate]} of ${y}`;
}

const columnOf = (profile: DatasetProfile, name: string | undefined) => (name === undefined ? undefined : profile.columns.find((c) => c.name === name));

/** Drops unset roles and makes the aggregate agree with the measure. */
function tidy(state: VizState, profile: DatasetProfile): VizState {
  const encoding: Encoding = {};
  for (const role of ['x', 'y', 'color', 'size', 'case', 'event', 'time'] as const) if (state.encoding[role]) encoding[role] = state.encoding[role];
  if (state.encoding.levels?.length) encoding.levels = state.encoding.levels;
  const y = columnOf(profile, encoding.y);
  const aggregate = !y ? 'count' : y.type !== 'number' && state.aggregate !== 'count' ? 'distinct' : state.aggregate;
  return { ...state, encoding, aggregate };
}

/** Switches type, keeping the options the new type has too. */
function withType(state: VizState, spec: ChartSpec): VizState {
  const options = defaultOptions(spec);
  for (const o of spec.options) {
    const kept = state.options[o.key];
    if (kept !== undefined && optionProblem(spec, o.key, kept) === null) options[o.key] = kept;
  }
  return { ...state, chartType: spec.id, options, limit: spec.supports.limit ? state.limit : null };
}

// ---------- Changing the chart type ----------

/**
 * Fits the old chart's columns into the new chart's roles. The same role can mean different things: a histogram's x is a
 * measure while a bar chart's x is a category, so columns move by what they mean and not only by the role's name.
 */
function carryEncoding(state: VizState, from: ChartSpec, to: ChartSpec, profile: DatasetProfile): Encoding {
  const old = state.encoding;
  const isPair = (s: ChartSpec) => !!getChartDef(s.id).pair;
  const names = from.view === 'hierarchy' ? old.levels ?? [] : from.view === 'sequences' ? [old.event] : isPair(from) || from.view === 'bins' ? [old.color] : [old.x, old.color];
  const measure = from.view === 'bins' ? old.x : old.y;
  const initial = defaultState(to.id, profile).encoding;
  const next: Encoding = {};
  const used = new Set<string>();

  const usable = (role: Role, name: string | undefined): name is string => {
    const column = columnOf(profile, name);
    const spec = findRole(to, role);
    return !!column && !!spec && !used.has(column.name) && fits(to, spec, column);
  };
  const place = (role: Exclude<Role, 'levels'>, ...candidates: (string | undefined)[]) => {
    const found = candidates.find((c) => usable(role, c));
    if (found) {
      next[role] = found;
      used.add(found);
    }
  };
  /** Only for required roles: the default column, or else any that fits. */
  const fallback = (role: Exclude<Role, 'levels'>): string[] => {
    if (!findRole(to, role)?.required) return [];
    const rest = profile.columns.filter((c) => c.distinct > 1).sort((a, b) => Number(a.type === 'number') - Number(b.type === 'number'));
    return [initial[role], ...(role === 'color' ? [initial.x] : []), ...rest.map((c) => c.name)].filter((c) => c !== undefined);
  };

  const { encode } = getChartDef(to.id);
  if (encode) return encode(profile, [...names, old.x, old.event, old.time].filter((n) => n !== undefined));

  if (to.view === 'hierarchy') {
    const kept = names.filter((n, i): n is string => usable('levels', n) && names.indexOf(n) === i);
    next.levels = kept.length ? kept : initial.levels;
    place('y', measure);
  } else if (to.view === 'bins') {
    place('x', isPair(from) ? old.x : undefined, measure, old.x, ...fallback('x'));
    place('color', from.view === 'boxes' || getChartDef(from.id).lanes ? old.x : old.color);
  } else if (isPair(to)) {
    place('y', measure);
    place('x', old.x, ...fallback('x'));
    if (!next.y) place('y', ...fallback('y'));
    place('size', old.size, ...fallback('size'));
    place('color', old.color, ...names);
  } else {
    place('x', ...(isPair(from) && isTrend(to) ? [old.x] : []), ...(isTrend(to) ? [old.time] : []), ...(to.view === 'series' ? names.slice(0, 1) : names));
    if (findRole(to, 'color')) place('color', names[1], ...(isPair(from) && isTrend(to) ? [old.color] : []));
    place('y', measure, ...fallback('y'));
    if (!next.x) place('x', ...fallback('x'));
    if (!next.color) place('color', ...fallback('color'));
  }
  return next;
}

function setChartType(state: VizState, id: string, profile: DatasetProfile): VizState {
  const from = getChartSpec(state.chartType);
  const to = getChartSpec(id);
  if (from.id === to.id) return state;
  const encoding = carryEncoding(state, from, to, profile);
  const oldX = columnOf(profile, state.encoding.x);
  const newX = columnOf(profile, encoding.x);
  const y = columnOf(profile, encoding.y);
  // A limit or order that was only the old chart's default shouldn't stick to the new one.
  const customLimit = state.limit !== null && state.limit !== defaultLimit(from, state.encoding, profile);
  const usual = defaultSort(from, oldX);
  const customSort = from.supports.sort && to.supports.sort && isTrend(from) === isTrend(to)
    && (state.sort.by !== usual.by || state.sort.order !== usual.order) && isOrdered(oldX) === isOrdered(newX);
  return tidy({
    ...withType(state, to),
    encoding,
    aggregate: state.aggregate === 'count' && !(from.supports.aggregate && state.encoding.y) ? defaultAggregate(to, y) : state.aggregate,
    sort: customSort ? state.sort : defaultSort(to, newX),
    limit: to.supports.limit ? (customLimit ? state.limit : defaultLimit(to, encoding, profile)) : null,
    collapsed: from.view === 'hierarchy' && to.view === 'hierarchy' ? state.collapsed : [],
  }, profile);
}

// ---------- Setting roles ----------

function setColor(state: VizState, spec: ChartSpec, name: string | null, profile: DatasetProfile): VizState {
  if (name === null) {
    const single = getChartDef(spec.id).unsplit;
    const { color: _, ...rest } = state.encoding;
    if (single) return tidy({ ...withType(state, getChartSpec(single)), encoding: rest }, profile);
    if (findRole(spec, 'color')?.required) throw new VizError(`${sentence(chartPhrase(spec))} needs ${findRole(spec, 'color')!.label}. Pick another column, or change the chart type.`);
    return tidy({ ...state, encoding: rest }, profile);
  }
  const { split } = getChartDef(spec.id);
  const target = split ? getChartSpec(split) : spec;
  const role = findRole(target, 'color');
  if (!role) throw new VizError(`${sentence(chartPhrase(spec))} can't be split into groups. Its roles are: ${roleNames(spec)}.`);
  const column = findColumn(profile, name);
  if (target.view === 'series' && column.name === state.encoding.x) {
    throw new VizError(`${column.name} is already ${findRole(target, 'x')!.label} in this chart, so it is already split by it. Pick a different column to group by, or put another column on ${findRole(target, 'x')!.label} first.`);
  }
  const problem = columnProblem(target, role, column, profile);
  if (problem) throw new VizError(problem);
  return tidy({ ...withType(state, target), encoding: { ...state.encoding, color: column.name } }, profile);
}

function setRole(state: VizState, spec: ChartSpec, roleName: Role, name: string | null, profile: DatasetProfile): VizState {
  if (roleName === 'levels') throw new VizError('Use set_levels, add_level, move_level or remove_level to change the levels.');
  const { split, unsplit } = getChartDef(spec.id);
  if (roleName === 'color' && split && name === null) return state;
  if (roleName === 'color' && (split || findRole(spec, 'color'))) return setColor(state, spec, name, profile);
  const role = findRole(spec, roleName);
  if (!role) {
    const hint = spec.view === 'hierarchy' ? ' Use add_level or set_levels to choose what it is split by.' : '';
    throw new VizError(`${sentence(chartPhrase(spec))} has no "${roleName}" role. Its roles are: ${roleNames(spec)}.${hint}`);
  }
  if (name === null) {
    if (role.required) throw new VizError(`${sentence(chartPhrase(spec))} needs ${role.label}, so it can't be empty. Pick another column instead.`);
    const encoding = { ...state.encoding };
    delete encoding[roleName];
    return tidy({ ...state, encoding }, profile);
  }
  const column = findColumn(profile, name);
  const problem = columnProblem(spec, role, column, profile);
  if (problem) throw new VizError(problem);
  const encoding = { ...state.encoding, [roleName]: column.name };
  let next: VizState = { ...state, encoding };

  if (roleName === 'x' && spec.view === 'series') {
    const before = columnOf(profile, state.encoding.x);
    if (state.encoding.color === column.name) {
      // The same column can't do both jobs, so the two trade places when they can.
      const color = findRole(spec, 'color');
      if (before && color && fits(spec, color, before)) encoding.color = before.name;
      else return setRole(setColor(state, spec, null, profile), getChartSpec(unsplit ?? spec.id), 'x', name, profile);
    }
    // Largest-first makes no sense along a time axis, nor time order for names.
    if (isOrdered(before) !== isOrdered(column)) next = { ...next, sort: defaultSort(spec, column) };
  }
  if (roleName === 'y' && (state.aggregate === 'count' || (column.type === 'number' && state.aggregate === 'distinct'))) {
    next = { ...next, aggregate: defaultAggregate(spec, column) };
  }
  return tidy(next, profile);
}

const roleNames = (spec: ChartSpec) => spec.roles.map((r) => `${r.role} (${r.label})`).join(', ');
const sentence = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

// ---------- Levels ----------

function requireLevels(state: VizState, spec: ChartSpec): string[] {
  if (spec.view !== 'hierarchy') {
    throw new VizError(`${sentence(chartPhrase(spec))} has no levels. Change the chart type to treelike, treemap or sunburst first, or use group_by.`);
  }
  return state.encoding.levels ?? [];
}

function withLevels(state: VizState, spec: ChartSpec, columns: string[], profile: DatasetProfile): VizState {
  const role = findRole(spec, 'levels')!;
  if (columns.length > MAX_LEVELS) throw new VizError(`At most ${MAX_LEVELS} levels can be nested. Remove one first.`);
  for (const name of columns) {
    const problem = columnProblem(spec, role, findColumn(profile, name), profile);
    if (problem) throw new VizError(problem);
  }
  const old = state.encoding.levels ?? [];
  // Folded paths still point at the same nodes only when the earlier levels didn't move.
  const collapsed = old.every((l, i) => columns[i] === l) ? state.collapsed : [];
  return tidy({ ...state, encoding: { ...state.encoding, levels: columns }, collapsed }, profile);
}

function addLevel(state: VizState, spec: ChartSpec, name: string, index: number | undefined, profile: DatasetProfile): ActionResult {
  const levels = requireLevels(state, spec);
  const column = findColumn(profile, name).name;
  if (levels.includes(column)) throw new VizError(`${column} is already a level. The levels are: ${levels.join(', ')}. Use move_level to change its place.`);
  const at = Math.max(0, Math.min(levels.length, index === undefined ? levels.length : Math.trunc(index)));
  return {
    state: withLevels(state, spec, [...levels.slice(0, at), column, ...levels.slice(at)], profile),
    summary: at === 0 ? `Added ${column} as the first level` : `Nested ${column} under ${levels[at - 1]}`,
  };
}

function findLevel(levels: string[], name: string, profile: DatasetProfile): string {
  const column = findColumn(profile, name).name;
  if (!levels.includes(column)) throw new VizError(`${column} is not a level of this chart. The levels are: ${levels.join(', ') || 'none yet'}.`);
  return column;
}

// ---------- Options ----------

function optionProblem(spec: ChartSpec, key: string, value: unknown): string | null {
  const option = spec.options.find((o) => o.key === key);
  if (!option) {
    return spec.options.length
      ? `${sentence(chartPhrase(spec))} has no option "${key}". Its options are: ${spec.options.map((o) => o.key).join(', ')}.`
      : `${sentence(chartPhrase(spec))} has no options to set.`;
  }
  if (option.kind === 'boolean' && typeof value !== 'boolean') return `Option "${key}" must be true or false.`;
  if (option.kind === 'number') {
    const { min = -Infinity, max = Infinity } = option;
    if (typeof value !== 'number' || !(value >= min && value <= max)) return `Option "${key}" must be a number from ${min} to ${max}.`;
  }
  if (option.kind === 'select' && !option.choices?.some((c) => c.value === value)) {
    return `Option "${key}" must be one of: ${option.choices?.map((c) => c.value).join(', ')}.`;
  }
  return null;
}

function setOption(state: VizState, spec: ChartSpec, key: string, raw: unknown): ActionResult {
  const option = spec.options.find((o) => o.key.toLowerCase() === String(key).trim().toLowerCase());
  let value = raw;
  if (option?.kind === 'boolean' && typeof raw === 'string' && /^(true|false)$/i.test(raw)) value = raw.toLowerCase() === 'true';
  if (option?.kind === 'number' && typeof raw === 'string' && raw.trim() !== '') value = Number(raw);
  if (option?.kind === 'select') value = option.choices?.find((c) => c.value.toLowerCase() === String(raw).toLowerCase())?.value ?? raw;
  const problem = optionProblem(spec, option?.key ?? key, value);
  if (problem || !option) throw new VizError(problem ?? `There is no option "${key}".`);
  const shown = option.choices?.find((c) => c.value === value)?.label ?? String(value);
  return {
    state: { ...state, options: { ...state.options, [option.key]: value as string | number | boolean } },
    summary: option.kind === 'boolean' ? `Turned ${value ? 'on' : 'off'} "${option.label}"` : `Set ${option.label.toLowerCase()} to ${shown.toLowerCase()}`,
  };
}

// ---------- The public functions ----------

/** "top 10", "bottom 10" or "first 10", by how the marks are sorted. */
export function limitText(state: VizState): string {
  return `${state.sort.by !== 'value' ? 'first' : state.sort.order === 'desc' ? 'top' : 'bottom'} ${state.limit}`;
}

function requireSupport(spec: ChartSpec, control: 'aggregate' | 'sort' | 'limit', why: string): void {
  if (!spec.supports[control]) throw new VizError(`${sentence(chartPhrase(spec))} has no ${control}: ${why}`);
}

export function applyAction(state: VizState, action: VizAction, profile: DatasetProfile): ActionResult {
  const spec = getChartSpec(state.chartType);
  switch (action.type) {
    case 'set_chart_type': {
      const id = findChartId(String(action.chartType)) ?? action.chartType;
      const next = setChartType(state, id, profile);
      return { state: next, summary: `Changed to ${chartPhrase(getChartSpec(id))}` };
    }

    case 'set_encoding': {
      const next = setRole(state, spec, action.role, action.column, profile);
      const now = getChartSpec(next.chartType);
      const label = (findRole(now, action.role) ?? findRole(spec, action.role))?.label ?? action.role;
      const column = action.column === null ? null : findColumn(profile, action.column).name;
      if (action.role === 'color') return { state: next, summary: column ? `Grouped by ${column}` : 'Removed the grouping' };
      if (column === null) return { state: next, summary: action.role === 'y' && spec.supports.aggregate ? 'Cleared the measure to count rows' : `Cleared ${label.toLowerCase()}` };
      if (action.role === 'y' && spec.supports.aggregate) return { state: next, summary: `Set the measure to the ${measureText(next)}` };
      const swapped = action.role === 'x' && state.encoding.color === column && next.encoding.color === state.encoding.x;
      return { state: next, summary: swapped ? `Swapped ${state.encoding.x} and ${column}` : `Set ${label.toLowerCase()} to ${column}` };
    }

    case 'group_by': {
      if (spec.view === 'hierarchy') {
        if (action.column !== null) return addLevel(state, spec, action.column, undefined, profile);
        const levels = requireLevels(state, spec);
        if (levels.length < 2) throw new VizError('Only one level is left, and the chart needs it. Use set_levels to replace it.');
        return { state: withLevels(state, spec, levels.slice(0, -1), profile), summary: `Removed the last level, ${levels[levels.length - 1]}` };
      }
      if (!spec.supports.groupBy && !findRole(spec, 'x')) throw new VizError(`${sentence(chartPhrase(spec))} can't be split into groups. Use a filter to look at one group at a time.`);
      // Charts with no colour split are grouped by their categories: slices, boxes, strips.
      const role: Role = getChartDef(spec.id).split || findRole(spec, 'color') ? 'color' : 'x';
      const next = setRole(state, spec, role, action.column, profile);
      return { state: next, summary: action.column === null ? 'Removed the grouping' : `Grouped by ${findColumn(profile, action.column).name}` };
    }

    case 'set_aggregate': {
      requireSupport(spec, 'aggregate', 'it draws the rows themselves. Change to a bar or line chart to combine rows.');
      if (!AGGREGATES.includes(action.aggregate)) throw new VizError(`There is no aggregate "${action.aggregate}". Choose one of: ${AGGREGATES.join(', ')}.`);
      const y = columnOf(profile, state.encoding.y);
      if (!y && action.aggregate !== 'count') {
        const numbers = profile.columns.filter((c) => c.type === 'number').map((c) => c.name);
        throw new VizError(`There is no measure yet, so the chart counts rows. Set y to a column first${numbers.length ? `, such as ${list(numbers.slice(0, 8), 'or')}` : ', but this dataset has no number columns'}.`);
      }
      if (y && y.type !== 'number' && action.aggregate !== 'count' && action.aggregate !== 'distinct') {
        throw new VizError(`${y.name} is not a number column, so it can only use count or distinct. Set y to a number column first.`);
      }
      const next = { ...state, aggregate: action.aggregate };
      return { state: next, summary: `Changed to the ${measureText(next)}` };
    }

    case 'set_sort': {
      requireSupport(spec, 'sort', 'its marks are placed by their values.');
      if (!SORTS.includes(action.by)) throw new VizError(`Sort by must be one of: ${SORTS.join(', ')}.`);
      const order = action.order ?? (action.by === 'value' ? 'desc' : 'asc');
      if (order !== 'asc' && order !== 'desc') throw new VizError('Sort order must be asc or desc.');
      const summary = action.by === 'none' ? 'Put the marks in the order of the data'
        : action.by === 'value' ? `Sorted by value, ${order === 'desc' ? 'largest' : 'smallest'} first`
          : `Sorted by label, ${order === 'asc' ? 'ascending' : 'descending'}`;
      return { state: { ...state, sort: { by: action.by, order } }, summary };
    }

    case 'add_filter': {
      // Before the values are looked at one by one.
      const given = action.filter?.value;
      if (Array.isArray(given) && given.length > MAX_FILTER_VALUES) {
        throw new VizError(`A filter can list at most ${MAX_FILTER_VALUES.toLocaleString('en-US')} values. List fewer, or use "contains" or a range.`);
      }
      const filter = normalizeFilter(action.filter, profile);
      const filters = [...state.filters.filter((f) => !replaces(filter, f)), filter];
      if (tooMuch(filters, state.filters, MAX_FILTERS, MAX_FILTER_TEXT)) {
        throw new VizError(`That is more filtering than one chart can hold: at most ${MAX_FILTERS} filters, with short lists of values. Remove a filter first.`);
      }
      return { state: { ...state, filters }, summary: `Filtered to ${filterText(filter)}` };
    }

    case 'remove_filter': {
      const column = findColumn(profile, action.column).name;
      if (!state.filters.some((f) => f.column === column)) {
        const filtered = [...new Set(state.filters.map((f) => f.column))];
        throw new VizError(`There is no filter on ${column}. ${filtered.length ? `Filtered columns: ${filtered.join(', ')}.` : 'Nothing is filtered.'}`);
      }
      return { state: { ...state, filters: state.filters.filter((f) => f.column !== column) }, summary: `Removed the filter on ${column}` };
    }

    case 'clear_filters':
      return { state: { ...state, filters: [] }, summary: 'Removed all filters' };

    case 'set_limit': {
      if (action.limit === null) return { state: { ...state, limit: null }, summary: 'Removed the limit' };
      requireSupport(spec, 'limit', 'use a filter to show less of the data.');
      if (!Number.isInteger(action.limit) || action.limit < 1) throw new VizError('The limit must be a whole number of 1 or more, or null for no limit.');
      const next = { ...state, limit: action.limit };
      return { state: next, summary: `Kept the ${limitText(next)}${spec.view === 'hierarchy' ? ' under each node' : ''}` };
    }

    case 'set_option':
      return setOption(state, spec, action.key, action.value);

    case 'add_level':
      return addLevel(state, spec, action.column, action.index, profile);

    case 'remove_level': {
      const levels = requireLevels(state, spec);
      const column = findLevel(levels, action.column, profile);
      return { state: withLevels(state, spec, levels.filter((l) => l !== column), profile), summary: `Removed the level ${column}` };
    }

    case 'move_level': {
      const levels = requireLevels(state, spec);
      const column = findLevel(levels, action.column, profile);
      if (!Number.isFinite(action.index)) throw new VizError('move_level needs an index. 0 is the outermost level.');
      const rest = levels.filter((l) => l !== column);
      const at = Math.max(0, Math.min(rest.length, Math.trunc(action.index)));
      const next = [...rest.slice(0, at), column, ...rest.slice(at)];
      return { state: withLevels(state, spec, next, profile), summary: at === 0 ? `Moved ${column} to the first level` : `Moved ${column} under ${next[at - 1]}` };
    }

    case 'set_levels': {
      requireLevels(state, spec);
      const columns = [...new Set(action.columns.map((c) => findColumn(profile, c).name))];
      return { state: withLevels(state, spec, columns, profile), summary: columns.length ? `Set the levels to ${columns.join(', then ')}` : 'Removed all levels' };
    }

    case 'toggle_node': {
      requireLevels(state, spec);
      if (typeof action.path !== 'string' || !action.path) throw new VizError('toggle_node needs the path of a node, such as "Asia / Eastern Asia".');
      const folded = state.collapsed.includes(action.path);
      const collapsed = folded ? state.collapsed.filter((p) => p !== action.path) : [...state.collapsed, action.path];
      if (!folded && tooMuch(collapsed, state.collapsed, MAX_FOLDED, MAX_FOLDED_TEXT)) throw new VizError('Too many nodes are folded. Unfold some, or use Unfold all, first.');
      return { state: { ...state, collapsed }, summary: `${folded ? 'Unfolded' : 'Folded'} ${action.path}` };
    }

    case 'expand_all':
      requireLevels(state, spec);
      return { state: { ...state, collapsed: [] }, summary: 'Unfolded every node' };

    case 'reset':
      return { state: defaultState(state.chartType, profile), summary: 'Reset the chart to its starting settings' };

    default:
      throw new VizError(`There is no action "${(action as { type?: unknown }).type}".`);
  }
}

/** Models often name the aggregate before the measure it needs. With no measure yet, the order can only mean one thing. */
function measureFirst(state: VizState, actions: VizAction[]): VizAction[] {
  const aggregate = actions.findIndex((a) => a.type === 'set_aggregate');
  const measure = actions.findIndex((a) => a.type === 'set_encoding' && a.role === 'y' && a.column !== null);
  if (state.encoding.y || aggregate < 0 || measure < aggregate) return actions;
  const rest = actions.filter((_, i) => i !== aggregate);
  return [...rest.slice(0, measure), actions[aggregate]!, ...rest.slice(measure)];
}

export function applyActions(state: VizState, actions: VizAction[], profile: DatasetProfile): ActionResult {
  if (JSON.stringify(actions).length > MAX_ACTIONS_TEXT) throw new VizError('That is too much to change at once. Use shorter lists, or fewer changes.');
  const summaries: { text: string; measure: boolean }[] = [];
  let current = state;
  measureFirst(state, actions).forEach((action) => {
    try {
      const result = applyAction(current, action, profile);
      const measure = action.type === 'set_aggregate'
        || (action.type === 'set_encoding' && action.role === 'y' && getChartSpec(current.chartType).supports.aggregate);
      const unchanged = JSON.stringify(result.state) === JSON.stringify(current);
      current = result.state;
      const last = summaries[summaries.length - 1];
      if (last && unchanged && (last.text === result.summary || (measure && last.measure))) return;
      // Choosing a measure and then how to combine it is one change: say only where it ended.
      if (last && measure && last.measure) {
        last.text = current.encoding.y && current.aggregate !== 'count' ? `Set the measure to the ${measureText(current)}` : result.summary;
        return;
      }
      summaries.push({ text: result.summary, measure });
    } catch (e) {
      if (e instanceof VizError && actions.length > 1) throw new VizError(`${action.type}: ${e.message} None of the ${actions.length} changes were made.`);
      throw e;
    }
  });
  const texts = summaries.map(({ text }, i) => (i === 0 ? text : text.charAt(0).toLowerCase() + text.slice(1)));
  return { state: current, summary: texts.join(', then ') };
}

export function validateState(state: VizState, profile: DatasetProfile): string | null {
  try {
    const spec = getChartSpec(state.chartType);
    for (const [name, value] of Object.entries(state.encoding)) {
      if (value === undefined) continue;
      const role = findRole(spec, name);
      if (!role) return `${sentence(chartPhrase(spec))} has no "${name}" role. Its roles are: ${roleNames(spec)}.`;
      if (Array.isArray(value) !== (name === 'levels')) return `"${name}" must be ${name === 'levels' ? 'a list of columns' : 'one column'}.`;
      const columns = Array.isArray(value) ? value : [value];
      if (new Set(columns).size !== columns.length) return 'The same column is used for two levels.';
      for (const c of columns) {
        const column = columnOf(profile, c);
        if (!column) findColumn(profile, c);
        if (!column) return `Column names must match exactly: "${c}".`;
        const problem = columnProblem(spec, role, column, profile);
        if (problem) return problem;
      }
    }
    const y = columnOf(profile, state.encoding.y);
    if (!AGGREGATES.includes(state.aggregate)) return `There is no aggregate "${state.aggregate}".`;
    if (!y && state.aggregate !== 'count') return 'With no measure, the aggregate must be count.';
    if (y && y.type !== 'number' && state.aggregate !== 'count' && state.aggregate !== 'distinct') return `${y.name} is not a number, so it can only use count or distinct.`;
    if (!SORTS.includes(state.sort?.by) || !['asc', 'desc'].includes(state.sort.order)) return 'The sort is not valid.';
    if (state.limit !== null && (!Number.isInteger(state.limit) || state.limit < 1)) return 'The limit must be a whole number of 1 or more, or null.';
    for (const f of state.filters) {
      normalizeFilter(f, profile);
      if (!columnOf(profile, f.column)) return `Column names must match exactly: "${f.column}".`;
    }
    for (const [key, value] of Object.entries(state.options)) {
      const problem = optionProblem(spec, key, value);
      if (problem) return problem;
    }
    if (!Array.isArray(state.collapsed)) return 'collapsed must be a list of paths.';
    return null;
  } catch (e) {
    if (e instanceof VizError) return e.message;
    throw e;
  }
}
