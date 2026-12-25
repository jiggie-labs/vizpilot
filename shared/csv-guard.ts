/**
 * Looks over delimited text before Papa Parse does. Papa builds every cell of a row, and an error for every stray quote, before
 * anything can stop it, so a small file can ask for gigabytes. This walks the text by the same rules as Papa (5.x) for quotes,
 * delimiters and line endings, keeping only counts, in time that grows in step with the file's length.
 *
 * It also chooses the line ending and the delimiter as Papa would, so that Papa never has to guess: its guessing parses rows
 * without any limit. tests/csv-guard.test.ts holds the two against each other.
 */
export interface Row {
  fields: number;
  /** Only white space: Papa is told to skip these. */
  blank: boolean;
}

export interface Walk {
  /** True stops the walk. */
  row(row: Row): boolean | void;
  /** A quote that is never closed, or closed in the wrong place. Return to read on as Papa does. */
  badQuote?(): void;
  /** Each cell, with its length in the file and how many there are in its row so far. */
  cell?(length: number, inRow: number): void;
}

export function walk(text: string, delimiter: string, newline: string, on: Walk): void {
  if (!text) return;
  const length = text.length;
  let cursor = 0;
  let nextDelimiter = text.indexOf(delimiter);
  let nextNewline = text.indexOf(newline);
  let fields = 0;
  let blank = true;

  const cell = (start: number, end: number) => {
    fields++;
    on.cell?.(end - start, fields);
    if (blank && end > start && text.slice(start, end).trim() !== '') blank = false;
  };
  const endRow = () => {
    const stop = on.row({ fields, blank });
    fields = 0;
    blank = true;
    return stop === true;
  };
  const finish = (end = length) => {
    cell(cursor, end);
    endRow();
  };
  /** The white space that may stand between a closing quote and what follows it. */
  const gap = (from: number, upTo: number) => (upTo > from && text.slice(from, upTo).trimStart() === '' ? upTo - from : 0);

  for (;;) {
    if (text[cursor] === '"') {
      let quote = cursor++;
      for (;;) {
        quote = text.indexOf('"', quote + 1);
        if (quote === -1) {
          on.badQuote?.();
          return finish();
        }
        if (quote === length - 1) return finish(quote);
        if (text[quote + 1] === '"') {
          quote++;
          continue;
        }
        if (nextDelimiter !== -1 && nextDelimiter < quote + 1) nextDelimiter = text.indexOf(delimiter, quote + 1);
        if (nextNewline !== -1 && nextNewline < quote + 1) nextNewline = text.indexOf(newline, quote + 1);

        const beforeDelimiter = gap(quote + 1, nextNewline === -1 ? nextDelimiter : Math.min(nextDelimiter, nextNewline));
        if (text.startsWith(delimiter, quote + 1 + beforeDelimiter)) {
          cell(cursor, quote);
          cursor = quote + 1 + beforeDelimiter + delimiter.length;
          if (nextDelimiter !== -1 && nextDelimiter < cursor) nextDelimiter = text.indexOf(delimiter, cursor);
          if (nextNewline !== -1 && nextNewline < cursor) nextNewline = text.indexOf(newline, cursor);
          break;
        }
        const beforeNewline = gap(quote + 1, nextNewline);
        if (text.startsWith(newline, quote + 1 + beforeNewline)) {
          cell(cursor, quote);
          cursor = quote + 1 + beforeNewline + newline.length;
          nextNewline = text.indexOf(newline, cursor);
          if (nextDelimiter !== -1 && nextDelimiter < cursor) nextDelimiter = text.indexOf(delimiter, cursor);
          if (endRow()) return;
          break;
        }
        on.badQuote?.();
        quote++;
      }
    } else if (nextDelimiter !== -1 && (nextDelimiter < nextNewline || nextNewline === -1)) {
      cell(cursor, nextDelimiter);
      cursor = nextDelimiter + delimiter.length;
      nextDelimiter = text.indexOf(delimiter, cursor);
    } else if (nextNewline !== -1) {
      cell(cursor, nextNewline);
      cursor = nextNewline + newline.length;
      nextNewline = text.indexOf(newline, cursor);
      if (endRow()) return;
    } else return finish();
  }
}

/** As Papa guesses it, from the first megabyte with what is in quotes left out. */
export function guessNewline(text: string): '\n' | '\r' | '\r\n' {
  const sample = text.slice(0, 1024 * 1024).replace(/"[^]*?"/g, '');
  const byReturn = sample.split('\r');
  const byFeed = sample.split('\n');
  if (byReturn.length === 1 || (byFeed.length > 1 && byFeed[0]!.length < byReturn[0]!.length)) return '\n';
  const feeds = byReturn.filter((part) => part[0] === '\n').length;
  return feeds >= byReturn.length / 2 ? '\r\n' : '\r';
}

const CANDIDATES = [',', '\t', '|', ';', '\u001e', '\u001f'];
const SAMPLE_ROWS = 10;

/** As Papa guesses it: the one that splits the first rows most evenly. */
export function guessDelimiter(text: string, newline: string): string {
  let best: string | undefined;
  let bestChange = 0;
  let bestAverage = 0;
  for (const candidate of CANDIDATES) {
    const rows: Row[] = [];
    walk(text, candidate, newline, { row: (row) => rows.push(row) >= SAMPLE_ROWS });
    let change = 0;
    let total = 0;
    let previous: number | undefined;
    let empty = 0;
    for (const { fields, blank } of rows) {
      if (blank) {
        empty++;
        continue;
      }
      total += fields;
      if (previous !== undefined) change += Math.abs(fields - previous);
      previous = fields;
    }
    const average = total / (rows.length - empty);
    if (average > 1.99 && (best === undefined || change < bestChange || (change === bestChange && average > bestAverage))) {
      best = candidate;
      bestChange = change;
      bestAverage = average;
    }
  }
  return best ?? ',';
}
