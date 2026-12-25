/** Reading an uploaded file. The server uses it for accounts, the browser for guests, so both see the same data. */
import Papa from 'papaparse';
import { guessDelimiter, guessNewline, walk } from './csv-guard';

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
/** Changes in one chart's history. Every answer about a chart carries all of it. */
export const MAX_STEPS = 500;

/**
 * The most a dataset's rows may take once unpacked. They are kept as JSON objects, so every row repeats every column name:
 * a 1 MB file with long names unpacks to 100 MB or more. Real files of the largest size allowed take 20 to 70 MB.
 */
export const MAX_UNPACKED_MB = 96;

/** Text that JSON leaves as it is, one byte a character. */
const PLAIN = /^[ !#-[\]-~]*$/;

/** The bytes of a string written as JSON in UTF-8. */
function jsonBytes(text: string): number {
  if (PLAIN.test(text)) return text.length + 2;
  const json = JSON.stringify(text);
  let bytes = json.length;
  for (let i = 0; i < json.length; i++) {
    const c = json.charCodeAt(i);
    // Each half of a surrogate pair is two of its four bytes.
    if (c > 127) bytes += c < 2048 || (c >= 0xd800 && c <= 0xdfff) ? 1 : 2;
  }
  return bytes;
}

/** About what the rows take as they are stored. An empty cell is stored as null. */
export function unpackedSize({ columns, rows }: Table): number {
  const names = columns.reduce((sum, name) => sum + jsonBytes(name) + 2, 2);
  let size = rows.length * names;
  for (const row of rows) for (const name of columns) size += Math.max(4, jsonBytes(row[name] as string));
  return size;
}

const tooBig = (message: string) => new ParseError(413, message);
const badRequest = (message: string) => new ParseError(400, message);
/** Characters that Postgres or JSON columns can't hold: NUL and lone surrogates. */
const clean = (text: string) => text.replace(/\u0000|[\uD800-\uDFFF]/gu, '');
const RESERVED = new Set(['__proto__', 'constructor', 'prototype']);
const MAX_CELL = 10_000;
/** What reading a delimited file may cost, well past anything real. A longer cell is refused; a shorter one is cut to MAX_CELL. */
const MAX_CELL_IN_FILE = 1_000_000;
/** Cells in one row, counting the empty ones that spreadsheets leave after the last column. */
const MAX_ROW_CELLS = 10_000;
/** Twice what the largest file allowed holds. */
const MAX_CELLS = 2_000_000;
const MAX_BLANK_ROWS = 100_000;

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

const tooMany = (maxRows: number) => tooBig(`The file has more than ${maxRows.toLocaleString('en-US')} rows. The limit is ${maxRows.toLocaleString('en-US')}.`);

/** Zip (and so Excel), PDF, gzip, old Office and Linux programs. */
const BINARY_STARTS = [[0x50, 0x4b, 0x03, 0x04], [0x25, 0x50, 0x44, 0x46, 0x2d], [0x1f, 0x8b], [0xd0, 0xcf, 0x11, 0xe0], [0x7f, 0x45, 0x4c, 0x46]];

/** A renamed spreadsheet or image is refused by what is in it, whatever its name says. Text holds no zero bytes. */
function checkIsText(data: Uint8Array) {
  if (BINARY_STARTS.some((start) => start.every((byte, i) => data[i] === byte)) || data.includes(0)) {
    throw badRequest('This isn’t a text file. Save it as CSV (UTF-8), TSV or JSON and upload that.');
  }
}

/** Refuses a file that would cost too much to read, or that Papa would refuse after reading it. */
function checkDelimited(text: string, delimiter: string, newline: string, limits: Limits) {
  const unclosed = () => badRequest('The file has a quote that is never closed.');
  let cells = 0;
  let rows = 0;
  let blank = 0;
  let header = false;
  walk(text, delimiter, newline, {
    badQuote: () => {
      throw unclosed();
    },
    cell: (length, inRow) => {
      if (length > MAX_CELL_IN_FILE) throw tooBig('The file has a cell that is too long.');
      // The header's cells are all counted, to say how many columns there are.
      if (header && inRow > MAX_ROW_CELLS) throw tooBig('The file has a row with too many values.');
      if (++cells > MAX_CELLS && header) throw tooBig('The file has too many values.');
    },
    row: (row) => {
      if (row.blank) {
        if (++blank > MAX_BLANK_ROWS) throw tooBig('The file has too many empty lines.');
        if (cells > MAX_CELLS) throw tooBig('The file has too many values.');
      } else if (!header) {
        header = true;
        if (row.fields > limits.maxColumns) checkSize(1, row.fields, limits);
      } else if (++rows > limits.maxRows) throw tooMany(limits.maxRows);
    },
  });
}

/**
 * Looks over JSON before it is turned into objects: a small file can ask for millions of them. Only brackets and commas
 * outside strings are counted, in one pass that keeps nothing.
 */
function checkJsonShape(text: string, { maxRows, maxColumns }: Limits) {
  let depth = 0;
  let objects = 0;
  let commas = 0;
  let inObject = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c === 34) {
      for (i++; i < text.length && text.charCodeAt(i) !== 34; i++) if (text.charCodeAt(i) === 92) i++;
    } else if (c === 91 || c === 123) {
      // An array, then objects in it, and nothing inside those.
      if (++depth > 2 || (depth === 2 && c === 91)) throw badRequest('A JSON file needs to be an array of flat objects, one per row.');
      if (c === 123) inObject = 0;
      if (c === 123 && ++objects > maxRows) throw tooMany(maxRows);
    } else if (c === 93 || c === 125) depth--;
    else if (c === 44) {
      if (depth > 1 && ++inObject > 1000) throw tooBig(`The file has too many columns. The limit is ${maxColumns}.`);
      if (++commas > (maxRows + 1) * (maxColumns + 1)) throw tooBig('The file has too many values.');
    }
  }
}

function parseDelimited(text: string, given: string, limits: Limits): Table {
  const newline = guessNewline(text);
  const delimiter = given || guessDelimiter(text, newline);
  checkDelimited(text, delimiter, newline, limits);
  const parsed = Papa.parse<string[]>(text, { delimiter, newline, header: false, skipEmptyLines: 'greedy' });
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
  checkJsonShape(text, limits);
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
  checkIsText(data);
  // Every byte order mark at the start, here and only here. Papa would drop one itself, and then the check before it and Papa
  // would not be reading the same text.
  const text = decode(data).replace(/^\uFEFF+/, '');
  const table =
    extension === 'csv' ? parseDelimited(text, '', limits)
    : extension === 'tsv' ? parseDelimited(text, '\t', limits)
    : extension === 'json' ? parseJson(text, limits)
    : undefined;
  if (!table) throw badRequest('Upload a .csv, .tsv or .json file.');
  const megabytes = Math.ceil(unpackedSize(table) / 1024 / 1024);
  if (megabytes > MAX_UNPACKED_MB) {
    throw tooBig(`Opened, this file would take ${megabytes} MB, because every row repeats the column names. The limit is ${MAX_UNPACKED_MB} MB. Shorten the names, or remove rows or columns.`);
  }
  return table;
}
