/** Checking, describing and applying filters. Private. */
import { findColumn, list } from './fit';
import { parseDate, parseNumber } from './profile';
import { cellText, clip, MISSING } from './stats';
import { VizError, type Cell, type ColumnProfile, type DatasetProfile, type Filter, type FilterOp, type Row } from './types';

export const FILTER_OPS: FilterOp[] = ['in', 'not_in', 'eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'between', 'contains'];
const RANGE_OPS: FilterOp[] = ['gt', 'gte', 'lt', 'lte', 'between'];
/**
 * "contains" searches inside every cell, and the time a search can take grows with the length of what is looked for. A chart
 * saved with longer text still opens: it says this instead of searching, and the filter can be removed.
 */
export const MAX_CONTAINS = 200;

/** Turns a filter value into the column's own type, so "1990" works on a number column and "yes" on a boolean one. */
function toCell(value: unknown, column: ColumnProfile): Cell {
  if (value === null || value === MISSING) return null;
  if (typeof value === 'object') throw new VizError(`The filter on "${column.name}" needs plain values, not lists or objects inside a list.`);
  if (column.type === 'number') {
    const n = parseNumber(value);
    if (n === null) throw new VizError(`"${column.name}" is a number column, so the filter needs a number, not "${String(value)}".`);
    return n;
  }
  if (column.type === 'date') {
    const text = String(value).trim();
    // "2020" and "2020-05" stay partial: they stand for the whole year or month.
    const date = /^\d{4}(-(0[1-9]|1[0-2]))?$/.test(text) ? text : parseDate(text);
    if (!date) throw new VizError(`"${column.name}" is a date column, so the filter needs a date such as 2020-01-31, not "${text}".`);
    return date;
  }
  if (column.type === 'boolean') {
    if (/^(true|yes|1)$/i.test(String(value).trim())) return true;
    if (/^(false|no|0)$/i.test(String(value).trim())) return false;
    throw new VizError(`"${column.name}" holds yes/no values, so the filter needs true or false, not "${String(value)}".`);
  }
  return String(value).trim();
}

/** Uses the data's own spelling, and catches values that don't exist when the profile lists them all. */
function knownSpelling(value: Cell, column: ColumnProfile): Cell {
  if (typeof value !== 'string' || column.type === 'date' || !column.top) return value;
  const found = column.top.find((t) => t.value === value) ?? column.top.find((t) => t.value.toLowerCase() === value.toLowerCase());
  if (found) return found.value;
  if (column.distinct <= column.top.length) {
    throw new VizError(`"${value}" is not a value of ${column.name}. Its values are: ${column.top.map((t) => t.value).join(', ')}.`);
  }
  return value;
}

export function normalizeFilter(filter: Filter, profile: DatasetProfile): Filter {
  if (!filter || typeof filter !== 'object') throw new VizError('A filter needs a column, an op and a value.');
  const column = findColumn(profile, filter.column);
  const { op } = filter;
  if (!FILTER_OPS.includes(op)) throw new VizError(`There is no filter op "${op}". Choose one of: ${FILTER_OPS.join(', ')}.`);
  if (RANGE_OPS.includes(op) && column.type !== 'number' && column.type !== 'date') {
    throw new VizError(`"${op}" needs a number or date column, and ${column.name} is ${column.type}. Use "in" with a list of values, or "contains".`);
  }
  if (filter.value === undefined) throw new VizError(`The filter on "${column.name}" needs a value.`);
  if (op === 'contains') {
    const text = Array.isArray(filter.value) ? filter.value[0] : filter.value;
    if (text === null || text === undefined || String(text) === '') throw new VizError('"contains" needs some text to look for.');
    if (String(text).length > MAX_CONTAINS) {
      throw new VizError(`"contains" can look for at most ${MAX_CONTAINS} characters, and the filter on "${column.name}" has more. Use shorter text, or remove that filter.`);
    }
    return { column: column.name, op, value: String(text) };
  }
  const values = (Array.isArray(filter.value) ? filter.value : [filter.value]).map((v) => knownSpelling(toCell(v, column), column));
  if (op === 'between') {
    const [low, high] = values;
    if (values.length !== 2 || low == null || high == null) throw new VizError(`"between" needs two values, [low, high], for ${column.name}.`);
    return { column: column.name, op, value: low > high ? [high, low] : [low, high] };
  }
  if (op === 'in' || op === 'not_in') {
    if (!values.length) throw new VizError(`"${op}" needs at least one value for ${column.name}.`);
    return { column: column.name, op, value: [...new Set(values)] };
  }
  if (values.length !== 1) throw new VizError(`"${op}" takes one value. Use "${op === 'neq' ? 'not_in' : 'in'}" for a list.`);
  const value = values[0]!;
  if (value === null && RANGE_OPS.includes(op)) throw new VizError(`"${op}" needs a value for ${column.name}.`);
  return { column: column.name, op, value };
}

/** Whether a new filter takes the place of an old one: same column, and both set the same bound or both pick values. */
export function replaces(next: Filter, old: Filter): boolean {
  if (next.column !== old.column) return false;
  const parts = (op: FilterOp): string[] =>
    op === 'between' ? ['low', 'high'] : op === 'gt' || op === 'gte' ? ['low'] : op === 'lt' || op === 'lte' ? ['high'] : op === 'contains' ? ['text'] : ['values'];
  if (next.op === 'neq' && old.op === 'neq') return next.value === old.value;
  return parts(next.op).some((p) => parts(old.op).includes(p));
}

/** "Continent is Asia, Europe". */
export function filterText(filter: Filter): string {
  const all = Array.isArray(filter.value) ? filter.value : [filter.value];
  const shown = all.slice(0, 5).map((v) => clip(cellText(v))).join(', ') + (all.length > 5 ? ` and ${all.length - 5} more` : '');
  const words: Record<FilterOp, string> = {
    in: 'is', eq: 'is', not_in: 'is not', neq: 'is not', gt: 'above', gte: 'at least', lt: 'below', lte: 'at most', between: 'between', contains: 'contains',
  };
  return filter.op === 'between' ? `${filter.column} between ${list(all.map(cellText))}` : `${filter.column} ${words[filter.op]} ${shown}`;
}

function matcher(filter: Filter, column: ColumnProfile | undefined): (v: Cell) => boolean {
  const { op, value } = filter;
  const isDate = column?.type === 'date';
  const key = (v: Cell) => cellText(v).toLowerCase();
  const values = Array.isArray(value) ? value : [value];
  if (op === 'contains') {
    const needle = String(value).toLowerCase();
    return (v) => v !== null && String(v).toLowerCase().includes(needle);
  }
  /** Compares only as much of the date as the filter gives, so "at most 2020" includes all of 2020. */
  const compare = (v: Cell, bound: Cell): number => {
    if (isDate) {
      const b = String(bound);
      const a = String(v).slice(0, b.length);
      return a < b ? -1 : a > b ? 1 : 0;
    }
    return Number(v) - Number(bound);
  };
  switch (op) {
    case 'gt': return (v) => v !== null && compare(v, value as Cell) > 0;
    case 'gte': return (v) => v !== null && compare(v, value as Cell) >= 0;
    case 'lt': return (v) => v !== null && compare(v, value as Cell) < 0;
    case 'lte': return (v) => v !== null && compare(v, value as Cell) <= 0;
    case 'between': return (v) => v !== null && compare(v, values[0]!) >= 0 && compare(v, values[1]!) <= 0;
    default: {
      const keys = new Set(values.map(key));
      let has = (v: Cell) => keys.has(key(v));
      if (isDate) {
        // A date matches as much of it as was given. Grouped by length, so that a long list costs no more for each row.
        const byLength = new Map<number, Set<string>>();
        for (const b of values) {
          if (b === null) continue;
          const bound = String(b);
          const same = byLength.get(bound.length);
          if (same) same.add(bound);
          else byLength.set(bound.length, new Set([bound]));
        }
        has = (v) => {
          if (v === null) return keys.has(key(null));
          const date = String(v);
          for (const [length, bounds] of byLength) if (bounds.has(date.slice(0, length))) return true;
          return false;
        };
      }
      return op === 'in' || op === 'eq' ? has : (v) => !has(v);
    }
  }
}

export function filterRows(rows: Row[], filters: Filter[], profile: DatasetProfile): Row[] {
  if (!filters.length) return rows;
  const tests = filters.map((f) => [f.column, matcher(f, profile.columns.find((c) => c.name === f.column))] as const);
  return rows.filter((r) => tests.every(([column, test]) => test(r[column] ?? null)));
}
