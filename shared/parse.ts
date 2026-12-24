/** Reading an uploaded file. The server uses it for accounts, the browser for guests, so both see the same data. */
import Papa from 'papaparse';

export interface Limits {
  maxRows: number;
  maxColumns: number;
}

export interface Table {
  columns: string[];
  rows: Record<string, unknown>[];
}

/** Words for the person. 413: too big. 400: not readable. */
export class ParseError extends Error {
  status: 400 | 413;
  constructor(status: 400 | 413, message: string) {
    super(message);
    this.status = status;
  }
}

/** How much one person can keep, in an account or in a browser. */
export const MAX_DATASETS = 30;
export const MAX_VISUALIZATIONS = 200;

const tooBig = (message: string) => new ParseError(413, message);
const badRequest = (message: string) => new ParseError(400, message);
/** Characters that Postgres or JSON columns can't hold: NUL and lone surrogates. */
const clean = (text: string) => text.replace(/\u0000|[\uD800-\uDFFF]/gu, '');
const RESERVED = new Set(['__proto__', 'constructor', 'prototype']);
const MAX_CELL = 10_000;

/** Trims names, fills empty ones, and numbers repeats: "a", "a 2", "a 3". */
export function cleanHeaders(names: string[]): string[] {
  const used = new Set<string>();
  return names.map((raw, i) => {
    let base = clean(raw).replace(/\s+/g, ' ').trim().slice(0, 100) || `Column ${i + 1}`;
    if (RESERVED.has(base)) base = `${base} column`;
    let name = base;
    for (let n = 2; used.has(name); n++) name = `${base} ${n}`;
    used.add(name);
    return name;
  });
}

function decode(data: Uint8Array): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(data);
  } catch {
    // Old spreadsheet exports are often Windows-1252.
    return new TextDecoder('windows-1252').decode(data);
  }
}

function checkSize(rows: number, columns: number, { maxRows, maxColumns }: Limits) {
  if (columns > maxColumns) throw tooBig(`The file has ${columns} columns. The limit is ${maxColumns}.`);
  if (rows > maxRows) throw tooBig(`The file has ${rows.toLocaleString('en-US')} rows. The limit is ${maxRows.toLocaleString('en-US')}.`);
  if (!rows || !columns) throw badRequest('The file has no data rows.');
}

const toCell = (value: string) => clean(value).slice(0, MAX_CELL);

function parseDelimited(text: string, delimiter: string, limits: Limits): Table {
  const parsed = Papa.parse<string[]>(text, { delimiter, header: false, skipEmptyLines: 'greedy' });
  if (parsed.errors.some((e) => e.type === 'Quotes')) throw badRequest('The file has a quote that is never closed.');
  const [header, ...body] = parsed.data;
  if (!header) throw badRequest('The file is empty.');
  checkSize(body.length, header.length, limits);
  // A row longer than the header means the header doesn't name every column.
  if (body.some((row) => row.slice(header.length).some((cell) => cell.trim() !== ''))) {
    throw badRequest('Some rows have more values than there are column names.');
  }
  const columns = cleanHeaders(header);
  return { columns, rows: body.map((row) => Object.fromEntries(columns.map((name, i) => [name, toCell(row[i] ?? '')]))) };
}

function parseJson(text: string, limits: Limits): Table {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw badRequest('The file is not valid JSON.');
  }
  const flat = (row: unknown): row is Record<string, unknown> =>
    Boolean(row) && typeof row === 'object' && !Array.isArray(row) && Object.values(row as object).every((v) => v === null || typeof v !== 'object');
  if (!Array.isArray(data) || !data.every(flat)) throw badRequest('A JSON file needs to be an array of flat objects, one per row.');
  const keys = new Set<string>();
  for (const row of data) {
    for (const key of Object.keys(row)) keys.add(key);
    if (keys.size > limits.maxColumns) break;
  }
  checkSize(data.length, keys.size, limits);
  const original = [...keys];
  const columns = cleanHeaders(original);
  const rows = data.map((row) =>
    Object.fromEntries(columns.map((name, i) => {
      const key = original[i]!;
      const value = Object.hasOwn(row, key) ? row[key] : null;
      return [name, value === null ? '' : toCell(String(value))];
    })),
  );
  return { columns, rows };
}

/** A .csv, .tsv or .json upload as text cells. Throws a 400 or 413 with words for the person. */
export function parseUpload(filename: string, data: Uint8Array, limits: Limits): Table {
  const extension = /\.([a-z]+)$/i.exec(filename)?.[1]?.toLowerCase();
  const text = decode(data).replace(/^\uFEFF/, '');
  if (extension === 'csv') return parseDelimited(text, '', limits);
  if (extension === 'tsv') return parseDelimited(text, '\t', limits);
  if (extension === 'json') return parseJson(text, limits);
  throw badRequest('Upload a .csv, .tsv or .json file.');
}
