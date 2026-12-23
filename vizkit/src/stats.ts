/** Small numeric and text helpers shared by the other files. Private. */
import type { Aggregate, Cell, Row } from './types';

export const MISSING = '(missing)';

export const sum = (v: number[]): number => v.reduce((a, b) => a + b, 0);
export const mean = (v: number[]): number => sum(v) / v.length;

/** Linear-interpolation quantile (R's type 7) of an ascending array. */
export function quantile(sorted: number[], p: number): number {
  const at = (sorted.length - 1) * p;
  const lo = Math.floor(at);
  const a = sorted[lo] ?? NaN;
  const b = sorted[Math.min(lo + 1, sorted.length - 1)] ?? a;
  return a + (b - a) * (at - lo);
}

export function summarize(values: number[]) {
  const s = [...values].sort((a, b) => a - b);
  return {
    min: s[0]!, q1: quantile(s, 0.25), median: quantile(s, 0.5), mean: mean(s), q3: quantile(s, 0.75), max: s[s.length - 1]!,
  };
}

/** Removes floating-point dust such as 0.30000000000000004. */
export const clean = (n: number): number => Number(n.toPrecision(12));

/** A round step (1, 2 or 5 times a power of ten) that splits the span into about `count` parts. */
export function niceStep(span: number, count: number): number {
  const raw = span / count;
  const power = 10 ** Math.floor(Math.log10(raw));
  const error = raw / power;
  return clean((error >= Math.sqrt(50) ? 10 : error >= Math.sqrt(10) ? 5 : error >= Math.SQRT2 ? 2 : 1) * power);
}

export function pearson(xs: number[], ys: number[]): number | null {
  if (xs.length < 3) return null;
  const mx = mean(xs);
  const my = mean(ys);
  let sxy = 0;
  let sxx = 0;
  let syy = 0;
  xs.forEach((x, i) => {
    const dx = x - mx;
    const dy = ys[i]! - my;
    sxy += dx * dy;
    sxx += dx * dx;
    syy += dy * dy;
  });
  return sxx === 0 || syy === 0 ? null : Math.max(-1, Math.min(1, sxy / Math.sqrt(sxx * syy)));
}

/** Combines rows into one number, or null when there is nothing to combine. */
export function aggregateRows(rows: Row[], aggregate: Aggregate, column: string | undefined): number | null {
  if (!column || aggregate === 'count') return rows.length;
  if (aggregate === 'distinct') return new Set(rows.map((r) => r[column] ?? null).filter((v) => v !== null)).size;
  const values: number[] = [];
  for (const r of rows) {
    const v = r[column];
    if (typeof v === 'number') values.push(v);
  }
  if (!values.length) return null;
  switch (aggregate) {
    case 'sum': return clean(sum(values));
    case 'mean': return clean(mean(values));
    case 'median': return clean(quantile(values.sort((a, b) => a - b), 0.5));
    case 'min': return values.reduce((a, b) => Math.min(a, b));
    case 'max': return values.reduce((a, b) => Math.max(a, b));
  }
}

export const cellText = (v: Cell | undefined): string => (v === null || v === undefined || v === '' ? MISSING : String(v));

/** A number for people: 1,234,567 or 12.35 or 0.00123. */
export function fmt(n: number): string {
  if (!Number.isFinite(n)) return String(n);
  const abs = Math.abs(n);
  if (abs >= 1e15 || (abs > 0 && abs < 1e-4)) return n.toExponential(2);
  if (abs >= 1000) return n.toLocaleString('en-US', { maximumFractionDigits: 0 });
  if (abs >= 1) return n.toLocaleString('en-US', { maximumFractionDigits: 2 });
  return String(Number(n.toPrecision(3)));
}

export const percent = (share: number): string => `${fmt(Math.round(share * 1000) / 10)}%`;
export const clip = (s: string, max = 40): string => (s.length > max ? `${s.slice(0, max - 1)}…` : s);
export const plural = (n: number, word: string, many = `${word}s`): string => `${fmt(n)} ${n === 1 ? word : many}`;

const collator = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
const MONTH_NAME = /^(jan(uary)?|feb(ruary)?|mar(ch)?|apr(il)?|may|june?|july?|aug(ust)?|sept?(ember)?|oct(ober)?|nov(ember)?|dec(ember)?)$/i;
const DAY_NAME = /^(mon|tues?|wed(nes)?|thu(rs?)?|fri|sat(ur)?|sun)(day)?$/i;

/** Compares labels the way a person would order them: numbers by size, months and weekdays by the calendar, (missing) last. */
export function labelComparer(labels: string[]): (a: string, b: string) => number {
  const known = labels.filter((l) => l !== MISSING);
  const calendar = (names: string[]) => (l: string) => names.indexOf(l.slice(0, 3).toLowerCase());
  let compare: (a: string, b: string) => number = (a, b) => collator.compare(a, b);
  const byRank = (rank: (l: string) => number) => (a: string, b: string) => rank(a) - rank(b);
  if (known.length && known.every((l) => l.trim() !== '' && Number.isFinite(Number(l)))) compare = byRank(Number);
  else if (known.length && known.every((l) => MONTH_NAME.test(l))) compare = byRank(calendar(MONTHS));
  else if (known.length && known.every((l) => DAY_NAME.test(l))) compare = byRank(calendar(DAYS));
  return (a, b) => (a === MISSING || b === MISSING ? Number(a === MISSING) - Number(b === MISSING) : compare(a, b));
}

/** Whether labels have an order of their own (numbers, months, weekdays), which charts keep for groups. */
export function hasNaturalOrder(labels: string[]): boolean {
  const known = labels.filter((l) => l !== MISSING);
  return known.length > 0 && [(l: string) => Number.isFinite(Number(l)), (l: string) => MONTH_NAME.test(l), (l: string) => DAY_NAME.test(l)]
    .some((test) => known.every(test));
}

/**
 * At most `max` items, one from each of `max` equal stretches of the list, so the sample covers it evenly.
 * The generator has a fixed seed: the same input always gives the same sample.
 */
export function evenSample<T>(items: T[], max: number): T[] {
  if (items.length <= max) return items;
  let seed = 0x9e3779b9;
  const random = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const stretch = items.length / max;
  return Array.from({ length: max }, (_, i) => {
    const from = Math.floor(i * stretch);
    const to = Math.max(from + 1, Math.floor((i + 1) * stretch));
    return items[from + Math.floor(random() * (to - from))]!;
  });
}
