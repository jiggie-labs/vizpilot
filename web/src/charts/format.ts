/** Number, date and label formatting shared by every chart. */
import { utcFormat } from 'd3';
import type { ColumnType } from '../../../vizkit/src/types';

const full = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 });
const small = new Intl.NumberFormat('en-US', { maximumSignificantDigits: 3 });
const short = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 });
const percent = new Intl.NumberFormat('en-US', { style: 'percent', maximumFractionDigits: 1 });

/** The exact value, for tooltips and tables. */
export function fmtExact(v: number): string {
  if (!Number.isFinite(v)) return '–';
  return (Math.abs(v) < 1 && v !== 0 ? small.format(v) : full.format(v)).replace(/^-0$/, '0');
}
/** A short value for labels: 1.2M. */
export function fmtShort(v: number): string {
  return Math.abs(v) >= 10000 ? short.format(v) : fmtExact(Math.abs(v) >= 100 ? Math.round(v) : v);
}
export function fmtPercent(v: number): string {
  return v > 0 && v < 0.001 ? '<0.1%' : percent.format(v);
}
export const plural = (n: number, one: string, many = `${one}s`) => `${full.format(n)} ${n === 1 ? one : many}`;

/** One tick style for a whole axis, chosen from its largest value. */
export function tickFormatter(maxAbs: number, isPercent = false): (v: number) => string {
  if (isPercent) return (v) => percent.format(v);
  if (maxAbs >= 10000) return (v) => short.format(v);
  return (v) => fmtExact(v);
}

/** Whole numbers that are all years: written without a thousands comma. */
export function looksLikeYears(values: number[]): boolean {
  return values.length > 0 && values.every((v) => Number.isInteger(v) && v >= 1500 && v <= 2200);
}

/** Reads the ISO-like strings vizkit uses for dates (2024, 2024-03, 2024-03-05, full ISO). Null if it is not one. */
export function parseDate(s: string): Date | null {
  if (!/^\d{4}(-\d{2}(-\d{2})?)?/.test(s)) return null;
  const d = new Date(s.length === 4 ? `${s}-01-01` : s);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** Formats every x value of a chart in one style, by the finest date part any of them needs. */
export function xFormatter(xs: string[], type: ColumnType): (x: string) => string {
  if (type === 'date') {
    const dates = xs.map(parseDate).filter((d): d is Date => d !== null);
    if (dates.length === xs.length && dates.length > 0) {
      const day = dates.some((d) => d.getUTCDate() !== 1);
      const month = dates.some((d) => d.getUTCMonth() !== 0);
      const f = utcFormat(day ? '%b %-d, %Y' : month ? '%b %Y' : '%Y');
      return (x) => { const d = parseDate(x); return d ? f(d) : x; };
    }
  }
  if (type === 'number') {
    const nums = xs.map(Number);
    if (nums.every(Number.isFinite) && !looksLikeYears(nums)) return (x) => fmtExact(Number(x));
  }
  return (x) => (x === '' ? '(blank)' : x);
}

export const truncate = (s: string, max: number) => (s.length > max ? `${s.slice(0, Math.max(1, max - 1)).trimEnd()}…` : s);

let measurer: CanvasRenderingContext2D | null = null;
export function textWidth(s: string, size = 11.5, weight = 400): number {
  measurer ??= document.createElement('canvas').getContext('2d');
  if (!measurer) return s.length * size * 0.55;
  measurer.font = `${weight} ${size}px system-ui, -apple-system, "Segoe UI", sans-serif`;
  return measurer.measureText(s).width;
}
/** Cuts text to a pixel width. */
export function fitText(s: string, width: number, size = 11.5, weight = 400): string {
  if (textWidth(s, size, weight) <= width) return s;
  let lo = 1, hi = s.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (textWidth(truncate(s, mid), size, weight) <= width) lo = mid; else hi = mid - 1;
  }
  return truncate(s, lo);
}
