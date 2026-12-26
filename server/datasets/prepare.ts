/** Kept apart from the store, so that the reading process (parse-child.ts) loads no more than it needs. */
import { gzipSync } from 'node:zlib';
import { prepareDataset } from 'vizkit';
import type { Table } from '../../shared/parse';

/** Rows packed at a time, so that the whole JSON is never one string: it can be many times the size of the file. */
const PIECE = 2000;

/** The rows as gzipped JSON. Each piece is a gzip member of its own, and unpacking joins them. */
function pack(rows: object[]): Buffer {
  const members: Buffer[] = [];
  let from = 0;
  do {
    const text = JSON.stringify(rows.slice(from, from + PIECE)).slice(1, -1);
    const start = from === 0 ? '[' : ',';
    from += PIECE;
    // The quickest level: a large file is packed while its sender waits.
    members.push(gzipSync(`${start}${text}${from >= rows.length ? ']' : ''}`, { level: 1 }));
  } while (from < rows.length);
  return Buffer.concat(members);
}

/** Types the cells and computes the profile. */
export function prepare(table: Table) {
  const { profile, rows } = prepareDataset(table.rows, table.columns);
  return { profile, rows, data: pack(rows) };
}
