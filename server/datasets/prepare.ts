/** Kept apart from the store, so that the reading process (parse-child.ts) loads no more than it needs. */
import { gzipSync } from 'node:zlib';
import { prepareDataset } from 'vizkit';
import type { Table } from '../../shared/parse';

/**
 * A JSON array with each row on a line of its own, so that it can be read a few rows at a time (store.ts). JSON escapes the
 * line breaks inside cells, so there are no others.
 */
const pack = (rows: object[]) => `[\n${rows.map((row) => JSON.stringify(row)).join(',\n')}\n]`;

/** Types the cells and computes the profile. */
export function prepare(table: Table) {
  const { profile, rows } = prepareDataset(table.rows, table.columns);
  // The quickest level: a large file is packed while its sender waits.
  return { profile, rows, data: gzipSync(pack(rows), { level: 1 }) };
}
