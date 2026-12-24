/** The pass over delimited text must read it exactly as Papa Parse does. */
import { readdirSync, readFileSync } from 'node:fs';
import Papa from 'papaparse';
import { describe, expect, it } from 'vitest';
import { guessDelimiter, guessNewline, walk, type Row } from '../shared/csv-guard';
import { parseUpload } from '../shared/parse';

const ALPHABET = ['a', 'b', '1', ',', ',', '\t', ';', '|', '"', '"', '"', '\n', '\n', '\r', ' ', '\u00a0', '\u001e'];

/** The same numbers every run. */
function random(seed: number) {
  return () => (seed = (seed * 48271) % 2147483647) / 2147483647;
}

function agree(text: string, given: string) {
  const papa = Papa.parse<string[]>(text, { delimiter: given, header: false, skipEmptyLines: 'greedy' });
  const newline = guessNewline(text);
  const delimiter = given || guessDelimiter(text, newline);
  const rows: Row[] = [];
  let bad = false;
  walk(text, delimiter, newline, { row: (r) => void rows.push(r), badQuote: () => { bad = true; } });
  const seen = JSON.stringify(text);
  if (text) expect([delimiter, newline], seen).toEqual([papa.meta.delimiter, papa.meta.linebreak]);
  expect(bad, seen).toBe(papa.errors.some((e) => e.type === 'Quotes'));
  expect(rows.filter((r) => !r.blank).map((r) => r.fields), seen).toEqual(papa.data.map((r) => r.length));
}

describe('the pass over delimited text', () => {
  it('splits made-up text into the same rows and cells as Papa, and finds the same bad quotes', () => {
    const next = random(7);
    for (let i = 0; i < 20_000; i++) {
      const text = Array.from({ length: 1 + Math.floor(next() * 40) }, () => ALPHABET[Math.floor(next() * ALPHABET.length)]).join('');
      agree(text, i % 3 ? '' : '\t');
    }
  });

  it('reads ordinary files as they were read before', () => {
    const dir = new URL('../data/datasets/', import.meta.url);
    const limits = { maxRows: 50_000, maxColumns: 20 };
    const before = (text: string) => Papa.parse<string[]>(text, { delimiter: '', header: false, skipEmptyLines: 'greedy' }).data;
    const files = readdirSync(dir).filter((f) => f.endsWith('.csv')).map((f) => readFileSync(new URL(f, dir), 'utf8'));
    expect(files.length).toBeGreaterThan(5);
    const small = 'name,note\nAnn,"two\nlines, and ""quotes"""\nBo,plain\n';
    files.push(small, small.replace(/\n/g, '\r\n'), small.replace(/\n/g, '\r'), `\uFEFF${small}`, 'a;b\n1;2\n', 'a,b,,,\n1,2,,,\n\n\n3,4');
    for (const file of files) {
      const text = file.replace(/^\uFEFF/, '');
      agree(text, '');
      const [header, ...body] = before(text);
      const table = parseUpload('a.csv', Buffer.from(file), limits);
      expect(table.rows).toHaveLength(body.length);
      expect(table.rows.map((r) => table.columns.map((c) => r[c]))).toEqual(body.map((r) => table.columns.map((_, i) => r[i] ?? '')));
      expect(table.columns.length).toBe(header!.length);
    }
    // Windows-1252, as old spreadsheets write it.
    expect(parseUpload('a.csv', Buffer.from('city\nZ\xfcrich\n', 'latin1'), limits).rows).toEqual([{ city: 'Zürich' }]);
  });
});
