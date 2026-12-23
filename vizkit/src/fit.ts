/** Which columns can play which roles. Private. */
import { VizError, type Aggregate, type ChartSpec, type ColumnProfile, type DatasetProfile, type RoleSpec } from './types';

/** A number column with more distinct values than this can't name groups. */
export const FEW = 50;
export const MAX_LEVELS = 6;

const TYPE_WORDS = { number: 'number', category: 'category', date: 'date', text: 'text', boolean: 'yes/no' } as const;

export const list = (items: string[], word = 'and'): string =>
  items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} ${word} ${items[items.length - 1]}`;
/** "a bar chart", "an area chart". */
export function chartPhrase(spec: ChartSpec): string {
  const name = spec.id === 'treelike' ? 'treelike chart' : spec.name.toLowerCase();
  return `${/^[aeiou]/.test(name) ? 'an' : 'a'} ${name}`;
}

/** Finds a column ignoring case and outer spaces. Throws a VizError that lists the columns. */
export function findColumn(profile: DatasetProfile, name: string): ColumnProfile {
  const wanted = String(name).trim().toLowerCase();
  const found = profile.columns.find((c) => c.name === name) ?? profile.columns.find((c) => c.name.trim().toLowerCase() === wanted);
  if (!found) throw new VizError(`There is no column "${name}". The columns are: ${profile.columns.map((c) => c.name).join(', ')}.`);
  return found;
}

export const findRole = (spec: ChartSpec, role: string): RoleSpec | undefined => spec.roles.find((r) => r.role === role);

/** Whether the role names groups, so a number column needs few values. */
function needsFewValues(spec: ChartSpec, role: RoleSpec): boolean {
  if (role.role === 'color' || role.role === 'levels') return true;
  return role.role === 'x' && !role.accepts.includes('date') && spec.view !== 'bins' && spec.id !== 'scatter' && spec.id !== 'bubble';
}

export function fits(spec: ChartSpec, role: RoleSpec, column: ColumnProfile): boolean {
  if (!role.accepts.includes(column.type)) return false;
  return !(column.type === 'number' && needsFewValues(spec, role) && column.distinct > FEW);
}

/** Null if the column can play the role, else why not and which columns can. */
export function columnProblem(spec: ChartSpec, role: RoleSpec, column: ColumnProfile, profile: DatasetProfile): string | null {
  if (fits(spec, role, column)) return null;
  const options = profile.columns.filter((c) => fits(spec, role, c)).map((c) => c.name);
  const suggestion = options.length ? `Columns that fit: ${options.join(', ')}.` : 'No column in this dataset fits.';
  const why = role.accepts.includes(column.type)
    ? `it is a number with ${column.distinct} different values, and at most ${FEW} can be shown as groups`
    : `it is a ${TYPE_WORDS[column.type]} column, and ${role.label} takes ${list(role.accepts.map((t) => TYPE_WORDS[t]), 'or')} columns`;
  return `"${column.name}" can't be used for ${role.label} in ${chartPhrase(spec)}: ${why}. ${suggestion}`;
}

/** Whether the axis has an order of its own, so it should run left to right rather than by size. */
export const isOrdered = (column: ColumnProfile | undefined): boolean => column?.type === 'date' || column?.type === 'number';
export const isTrend = (spec: ChartSpec): boolean => ['line', 'multi_line', 'area', 'stacked_area'].includes(spec.id);

/** Charts that add values up to a whole. */
export const isAdditive = (spec: ChartSpec): boolean => spec.family === 'part-to-whole' || spec.family === 'hierarchy';

/** Years: numbers that name a point in time, so they are never added up or written with a comma. */
export const isYear = (c: ColumnProfile): boolean =>
  !!c.numeric && c.numeric.min > -5000 && c.numeric.max >= 1000 && c.numeric.max <= 2200 && /\b(year|yr)\b/i.test(c.name);

const RATE = /\b(rate|ratio|percent|percentage|percentile|share|average|avg|mean|median|score|rating|index|age|expectancy|temperature|temp|length|width|height|depth|weight|mass|speed|wind|density|price|wage|latitude|longitude|lat|lon|lng|per)\b|%/i;
/** Whether adding up the column's values means something: populations yes, ages and rates no. A guess from the name. */
export const isSummable = (c: ColumnProfile): boolean => c.type === 'number' && !RATE.test(c.name) && !isYear(c);

/** The aggregate to start with when a measure is chosen. */
export function defaultAggregate(spec: ChartSpec, column: ColumnProfile | undefined): Aggregate {
  if (!column) return 'count';
  if (column.type !== 'number') return 'distinct';
  return isAdditive(spec) && isSummable(column) ? 'sum' : 'mean';
}
