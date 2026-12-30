import { summarize } from './stats';
import type { Cell, ColumnProfile, ColumnType, DatasetProfile, Row } from './types';

const NUMBER_SHARE = 0.95;
const BLANK = /^\s*(n\/a|null|nan|undefined|#n\/a)?\s*$/i;
/** Also blank in number, date and boolean columns. In a category column "NA" or "None" may be a real value (Namibia, say). */
const BLANK_IN_TYPED = /^\s*(na|none|-|–|\.|\?|missing|unknown)\s*$/i;
const YES = /^(true|yes)$/i;
const NO = /^(false|no)$/i;

/**
 * No number, date or blank word is longer. Some of the patterns here take time that grows with the square of the text's
 * length, so longer cells must never reach them.
 */
const LONGEST_TYPED = 100;
const matches = (pattern: RegExp, v: string): boolean => {
  const text = v.trim();
  return text.length <= LONGEST_TYPED && pattern.test(text);
};

const isBlank = (v: unknown): boolean =>
  v === null || v === undefined || (typeof v === 'number' && !Number.isFinite(v)) || (typeof v === 'string' && matches(BLANK, v));
const isTypedBlank = (v: unknown): boolean => isBlank(v) || (typeof v === 'string' && matches(BLANK_IN_TYPED, v));

/** Reads "1,234.5", "$12", "45%", "(3)" and plain numbers. Codes with leading zeros, such as "02139", are not numbers. */
export function parseNumber(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v !== 'string') return null;
  let s = v.trim();
  if (s.length > LONGEST_TYPED) return null;
  if (/^[-+]?0\d/.test(s)) return null;
  let sign = 1;
  if (/^\(.+\)$/.test(s)) {
    sign = -1;
    s = s.slice(1, -1);
  }
  s = s.replace(/^([-+]?)\s*[$€£¥]\s*/, '$1').replace(/\s*%$/, '');
  if (/^[-+]?\d{1,3}(,\d{3})+(\.\d*)?$/.test(s)) s = s.replace(/,/g, '');
  if (!/^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(s)) return null;
  const n = sign * Number(s);
  return Number.isFinite(n) ? n : null;
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const pad = (n: number) => String(n).padStart(2, '0');

function isoDay(y: number, m: number, d: number): string | null {
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCMonth() === m - 1 && date.getUTCDate() === d ? `${String(y).padStart(4, '0')}-${pad(m)}-${pad(d)}` : null;
}

/**
 * The day with its time of day, such as "2:05 PM" or "14:05:09", as UTC. Just the day at midnight, and when what follows
 * the date is anything else.
 */
function withTime(day: string, time: string | undefined): string {
  const m = /^(\d{1,2}):(\d{2})(?::(\d{2}))?\s*([ap])?(?:\.?m\.?)?$/i.exec(time ?? '');
  if (!m) return day;
  const half = m[4]?.toLowerCase();
  const hour = half ? (+m[1]! % 12) + (half === 'p' ? 12 : 0) : +m[1]!;
  const [minute, second] = [+m[2]!, +(m[3] ?? 0)];
  if (hour > 23 || minute > 59 || second > 59 || !(hour || minute || second)) return day;
  return `${day}T${pad(hour)}:${pad(minute)}:${pad(second)}.000Z`;
}

/** To "2020-01-31", or a full UTC timestamp when there is a time of day. Null if it isn't a date. */
export function parseDate(v: unknown, dayFirst = false): string | null {
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v.toISOString();
  if (typeof v !== 'string') return null;
  const s = v.trim();
  if (s.length > LONGEST_TYPED) return null;
  let m = /^(\d{4})[-/.](\d{1,2})(?:[-/.](\d{1,2}))?$/.exec(s);
  if (m) return isoDay(+m[1]!, +m[2]!, m[3] ? +m[3] : 1);
  if (/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/.test(s)) {
    // No zone means UTC here, so the server and every browser agree.
    const text = s.replace(' ', 'T').replace(/\s+/g, '');
    const t = new Date(/(z|[-+]\d{2}:?\d{2})$/i.test(text) ? text : `${text}Z`);
    if (Number.isNaN(t.getTime())) return null;
    const iso = t.toISOString();
    return iso.endsWith('T00:00:00.000Z') ? iso.slice(0, 10) : iso;
  }
  m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4}|\d{2})(?:\s+(\d{1,2}:\d{2}.*))?$/.exec(s);
  if (m) {
    const year = m[3]!.length === 2 ? (+m[3]! < 50 ? 2000 : 1900) + +m[3]! : +m[3]!;
    const day = dayFirst ? isoDay(year, +m[2]!, +m[1]!) : isoDay(year, +m[1]!, +m[2]!);
    return day && withTime(day, m[4]);
  }
  const month = (name: string) => MONTHS.indexOf(name.slice(0, 3).toLowerCase()) + 1;
  m = /^([a-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})$/i.exec(s);
  if (m && month(m[1]!)) return isoDay(+m[3]!, month(m[1]!), +m[2]!);
  m = /^(\d{1,2})[\s-]([a-z]{3,9})\.?[\s-](\d{4})$/i.exec(s);
  if (m && month(m[2]!)) return isoDay(+m[3]!, month(m[2]!), +m[1]!);
  m = /^([a-z]{3,9})\.?[\s-](\d{4})$/i.exec(s);
  if (m && month(m[1]!)) return isoDay(+m[2]!, month(m[1]!), 1);
  return null;
}

/** "13/02/2020" can only be day first, so one such value settles how the whole column is read. */
const isDayFirst = (values: unknown[]): boolean =>
  values.some((v) => typeof v === 'string' && Number(/^\s*(\d{1,2})[-/.]\d{1,2}[-/.]\d{2,4}/.exec(v)?.[1]) > 12);

function parseBoolean(v: unknown): boolean | null {
  if (typeof v === 'boolean') return v;
  if (typeof v !== 'string') return null;
  return YES.test(v.trim()) ? true : NO.test(v.trim()) ? false : null;
}

function inferType(values: unknown[], rowCount: number): ColumnType {
  const typed = values.filter((v) => !isTypedBlank(v));
  const share = (test: (v: unknown) => boolean) => (typed.length ? typed.filter(test).length / typed.length : 0);
  if (share((v) => parseBoolean(v) !== null) === 1) return 'boolean';
  if (share((v) => parseNumber(v) !== null) >= NUMBER_SHARE) return 'number';
  const dayFirst = isDayFirst(typed);
  if (share((v) => parseDate(v, dayFirst) !== null) >= NUMBER_SHARE) return 'date';
  const distinct = new Set(values.filter((v) => !isBlank(v)).map(String)).size;
  return distinct <= Math.max(50, rowCount * 0.05) ? 'category' : 'text';
}

function converter(type: ColumnType, values: unknown[]): (v: unknown) => Cell {
  if (type === 'number') return parseNumber;
  if (type === 'boolean') return parseBoolean;
  if (type === 'date') {
    const dayFirst = isDayFirst(values);
    return (v) => parseDate(v, dayFirst);
  }
  return (v) => (isBlank(v) ? null : typeof v === 'object' ? JSON.stringify(v) : String(v).trim());
}

/** The column's summary, and its cells as that summary types them. */
function typeColumn(name: string, raw: unknown[]): { profile: ColumnProfile; cells: Cell[] } {
  const type = inferType(raw, raw.length);
  const convert = converter(type, raw);
  const cells = raw.map(convert);
  const values = cells.filter((v) => v !== null);
  const counts = new Map<string, number>();
  for (const v of values) counts.set(String(v), (counts.get(String(v)) ?? 0) + 1);
  const profile: ColumnProfile = {
    name, type, count: values.length, missing: raw.length - values.length, distinct: counts.size, sample: [...counts.keys()].slice(0, 5),
  };
  if (!values.length) return { profile, cells };
  if (type === 'number') {
    const numbers = values as number[];
    const s = summarize(numbers);
    const variance = numbers.length > 1 ? numbers.reduce((a, v) => a + (v - s.mean) ** 2, 0) / (numbers.length - 1) : 0;
    profile.numeric = { ...s, sd: Math.sqrt(variance) };
    return { profile, cells };
  }
  if (type === 'date') {
    const sorted = (values as string[]).sort();
    profile.dateRange = { min: sorted[0]!, max: sorted[sorted.length - 1]! };
  }
  profile.top = [...counts].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([value, count]) => ({ value, count }));
  return { profile, cells };
}

export function profileDataset(rows: Record<string, unknown>[], columns?: string[]): DatasetProfile {
  const names = columns ?? Object.keys(rows[0] ?? {});
  return { rowCount: rows.length, columns: names.map((name) => typeColumn(name, rows.map((r) => r[name])).profile) };
}

/** profileDataset and coerceRows in one go, which reads each cell once less. For a server with a large file to take in. */
export function prepareDataset(rows: Record<string, unknown>[], columns: string[]): { profile: DatasetProfile; rows: Row[] } {
  const typed = columns.map((name) => typeColumn(name, rows.map((r) => r[name])));
  return {
    profile: { rowCount: rows.length, columns: typed.map((t) => t.profile) },
    rows: rows.map((_, i) => {
      const out: Row = {};
      for (let c = 0; c < columns.length; c++) out[columns[c]!] = typed[c]!.cells[i]!;
      return out;
    }),
  };
}

export function coerceRows(rows: Record<string, unknown>[], profile: DatasetProfile): Row[] {
  const converters = profile.columns.map((c) => [c.name, converter(c.type, rows.map((r) => r[c.name]))] as const);
  return rows.map((r) => {
    const out: Row = {};
    for (const [name, convert] of converters) out[name] = convert(r[name]);
    return out;
  });
}
