import { gunzipSync, gzipSync } from 'node:zlib';
import type { Dataset, DatasetSummary } from '../../shared/api';
import type { Row } from 'vizkit';
import { prepareDataset } from 'vizkit';
import type { DbRow, Queryable } from '../db';
import { notFound } from '../http/errors';
import type { Table } from './parse';

export const SUMMARY_COLUMNS = 'id, owner_id, name, description, source, row_count, column_count, created_at';

export const toSummary = (row: DbRow): DatasetSummary => ({
  id: row.id,
  name: row.name,
  description: row.description,
  source: row.source,
  shared: row.owner_id === null,
  rowCount: row.row_count,
  columnCount: row.column_count,
  createdAt: new Date(row.created_at).toISOString(),
});

export const toDataset = (row: DbRow): Dataset => ({ ...toSummary(row), profile: row.profile });

/** Shared datasets and the user's own. Anything else looks like it doesn't exist. */
export async function findDataset(q: Queryable, id: string, userId: string): Promise<DbRow> {
  const [row] = await q.query(
    `SELECT ${SUMMARY_COLUMNS}, profile FROM datasets WHERE id = $1 AND (owner_id IS NULL OR owner_id = $2)`,
    [id, userId],
  );
  if (!row) throw notFound();
  return row;
}

/** Types the cells and computes the profile. */
export function prepare(table: Table) {
  const { profile, rows } = prepareDataset(table.rows, table.columns);
  // The quickest level: a large file is packed while its sender waits, and on one processor everyone else does too.
  return { profile, rows, data: gzipSync(JSON.stringify(rows), { level: 1 }) };
}

// A dataset's rows never change for one user, so the last few are kept unpacked.
const cache = new WeakMap<object, Map<string, Row[]>>();
const CACHED = 2;

const forDatabase = (owner: object) => {
  const found = cache.get(owner) ?? new Map<string, Row[]>();
  cache.set(owner, found);
  return found;
};

function keep(mine: Map<string, Row[]>, id: string, rows: Row[]) {
  mine.delete(id);
  mine.set(id, rows);
  if (mine.size > CACHED) mine.delete(mine.keys().next().value!);
}

/** For rows that are needed as soon as they are saved: they need not be unpacked again. */
export const keepRows = (owner: object, id: string, rows: Row[]) => keep(forDatabase(owner), id, rows);

/** For a dataset that is about to be deleted: its rows are no use to anyone, and take memory. */
export const dropRows = (owner: object, id: string) => void forDatabase(owner).delete(id);

/** Call findDataset first: this checks no ownership. `owner` is the database, so that tests don't share a cache. */
export async function loadRows(owner: object, q: Queryable, id: string): Promise<Row[]> {
  const mine = forDatabase(owner);
  let rows = mine.get(id);
  if (!rows) {
    const [found] = await q.query('SELECT data FROM datasets WHERE id = $1', [id]);
    if (!found) throw notFound();
    rows = JSON.parse(gunzipSync(Buffer.from(found.data)).toString('utf8')) as Row[];
  }
  keep(mine, id, rows);
  return rows;
}
