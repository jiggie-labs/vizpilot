import type { Aggregate, Cell, ColumnProfile, ColumnType, Filter, FilterOp, ChartSpec } from 'vizkit';

export const count = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;

export function num(n: number | undefined): string {
  if (n === undefined || !Number.isFinite(n)) return '';
  if (Number.isInteger(n) && Math.abs(n) < 10000) return String(n); // years stay "1998"
  const abs = Math.abs(n);
  if (abs !== 0 && (abs >= 1e12 || abs < 1e-3)) return n.toExponential(2);
  return n.toLocaleString('en-US', { maximumSignificantDigits: abs >= 1000 ? Math.max(4, Math.ceil(Math.log10(abs))) : 4 });
}

export function cell(v: Cell | undefined): string {
  if (v === null || v === undefined) return '';
  return typeof v === 'number' ? String(v) : typeof v === 'boolean' ? (v ? 'true' : 'false') : v;
}

const rtf = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });
export function ago(iso: string): string {
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return '';
  const s = Math.min(0, (t - Date.now()) / 1000);
  if (s > -45) return 'just now';
  if (s > -3600) return rtf.format(Math.round(s / 60), 'minute');
  if (s > -86400) return rtf.format(Math.round(s / 3600), 'hour');
  if (s > -86400 * 30) return rtf.format(Math.round(s / 86400), 'day');
  return new Date(t).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' });
}

export const TYPE_LABEL: Record<ColumnType, string> = { number: 'number', category: 'category', date: 'date', text: 'text', boolean: 'yes/no' };
/** "category, text or number", or "any column". */
export function typesText(types: ColumnType[]): string {
  if (types.length >= Object.keys(TYPE_LABEL).length) return 'any column';
  const names = types.map((t) => TYPE_LABEL[t]);
  return names.length > 1 ? `${names.slice(0, -1).join(', ')} or ${names.at(-1)}` : names[0] ?? '';
}
export const AGGREGATE_LABEL: Record<Aggregate, string> = {
  count: 'Count of rows', sum: 'Sum', mean: 'Mean (average)', median: 'Median', min: 'Smallest', max: 'Largest', distinct: 'Number of distinct values',
};

export const OP_LABEL: Record<FilterOp, string> = {
  in: 'is one of', not_in: 'is not one of', eq: 'is', neq: 'is not', gt: 'is more than', gte: 'is at least', lt: 'is less than', lte: 'is at most',
  between: 'is between', contains: 'contains',
};
export function opsFor(type: ColumnType): FilterOp[] {
  switch (type) {
    case 'number': return ['gte', 'lte', 'between', 'gt', 'lt', 'eq', 'neq'];
    case 'date': return ['gte', 'lte', 'between', 'eq'];
    case 'text': return ['contains', 'eq', 'neq'];
    case 'boolean': return ['in', 'not_in'];
    default: return ['in', 'not_in', 'contains'];
  }
}
export function filterText(f: Filter): string {
  const list = (Array.isArray(f.value) ? f.value : [f.value]).map(cell);
  const value = f.op === 'between' ? list.join(' and ') : list.length > 4 ? `${list.slice(0, 3).join(', ')} and ${list.length - 3} more` : list.join(', ');
  return `${f.column} ${OP_LABEL[f.op]} ${value}`;
}

export function fit(score: number): { label: string; level: 'great' | 'good' | 'ok' | 'none' } {
  if (score >= 0.75) return { label: 'Great fit', level: 'great' };
  if (score >= 0.5) return { label: 'Good fit', level: 'good' };
  if (score > 0) return { label: 'Possible', level: 'ok' };
  return { label: "Doesn't fit", level: 'none' };
}

export const FAMILY_LABEL: Record<string, string> = {
  comparison: 'Compare values', trend: 'Show change over time', 'part-to-whole': 'Show parts of a whole',
  distribution: 'Show how values are spread', relationship: 'Show how two things relate', hierarchy: 'Show nested groups',
};

export const ORIGIN_LABEL: Record<ChartSpec['origin']['kind'], string> = { standard: 'Standard', adapted: 'Adapted', original: 'Original' };
/** Headings, in the order the gallery shows them. */
export const ORIGIN_GROUP: Record<ChartSpec['origin']['kind'], string> = { original: 'Original designs', adapted: 'Adapted designs', standard: 'Standard charts' };
/** An origin in a few words. */
export const originText = ({ kind, credits }: ChartSpec['origin']): string =>
  kind === 'standard' || !credits?.length ? ORIGIN_LABEL[kind] : `${ORIGIN_LABEL[kind]}, by ${credits.map((c) => c.name).join(' and ')}`;

export const isCategorical = (c: ColumnProfile) => c.type === 'category' || c.type === 'boolean';
