import { randomBytes } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import type { Publication, PublicChart } from '../../shared/api';
import { computeView } from 'vizkit';
import type { ChartView, DatasetProfile, TreeNode, VizState } from 'vizkit';
import { isUnconfirmed } from '../auth/confirm';
import type { Config } from '../config';
import { findDataset, loadRows } from '../datasets/store';
import type { Db, DbRow, Queryable } from '../db';
import { badRequest, HttpError, notFound } from '../http/errors';

/** Every value of a column that the chart shows. */
function shown(view: ChartView): Set<string> {
  if (view.kind === 'series') return new Set([...view.x, ...view.groups]);
  if (view.kind === 'points' || view.kind === 'bins') return new Set(view.groups);
  if (view.kind === 'boxes') return new Set(view.boxes.map((b) => b.group));
  if (view.kind === 'sequences') return new Set(view.events);
  const names = new Set<string>();
  const walk = (n: TreeNode) => { names.add(n.name); n.children.forEach(walk); };
  if (view.kind === 'hierarchy') view.root.children.forEach(walk);
  return names;
}

/**
 * What a visitor gets: the drawn view, and only as much of the settings and the profile as drawing it takes. Filters, folded
 * branches, statistics and the values of anything the chart doesn't show stay private.
 */
export function publicChart(name: string, state: VizState, view: ChartView, profile: DatasetProfile, source: PublicChart['source']): Omit<PublicChart, 'publishedAt'> {
  const { levels = [], ...roles } = state.encoding;
  const used = new Set([...Object.values(roles), ...levels]);
  const visible = shown(view);
  return {
    name,
    view,
    state: { ...state, filters: [], collapsed: [] },
    profile: {
      rowCount: 0,
      columns: profile.columns.filter((c) => used.has(c.name)).map((c) => ({
        name: c.name, type: c.type, count: 0, missing: 0, distinct: 0, sample: [],
        // A value's colour is its place in this list, so a hidden value keeps its place but not its name.
        // Case ids colour nothing and are never shown, so their list is left out whole.
        ...(c.top && c.name !== state.encoding.case && { top: c.top.map((t) => ({ value: visible.has(t.value) ? t.value : '\uFFFD', count: 0 })) }),
      })),
    },
    source,
  };
}

/**
 * Refuses an account that may not publish. What is public already stays, and can be taken down. Asked before a chart is
 * drawn, so that no work is done for a refusal, and again by `publish`, so that nothing can make a chart public without it.
 */
export async function checkMayPublish(q: Queryable, config: Config, userId: string): Promise<void> {
  if (await isUnconfirmed(q, config, userId)) throw new HttpError(403, 'unconfirmed', 'Confirm your email address before publishing.');
}

/**
 * What the chart shows now. Drawn before the transaction that publishes it: the rows of a large dataset are waited for in
 * turn, and doing that with a database connection in hand left none for anyone else.
 */
export async function drawForPublic(db: Db, viz: DbRow, userId: string) {
  const dataset = await findDataset(db, viz.dataset_id, userId);
  const [step] = await db.query('SELECT state FROM steps WHERE viz_id = $1 AND idx = $2', [viz.id, viz.head]);
  const state: VizState = step!.state;
  return { dataset, state, view: computeView(state, await loadRows(db, db, dataset.id), dataset.profile) };
}

/**
 * Publishes what was drawn, or updates what is public under the same address. `viz` is the user's own, locked, and the
 * caller has checked that it is still as it was drawn.
 */
export async function publish(
  drawn: Awaited<ReturnType<typeof drawForPublic>>, config: Config, tx: Queryable, viz: DbRow, userId: string,
): Promise<void> {
  await checkMayPublish(tx, config, userId);
  const { dataset, state, view } = drawn;
  if (view.kind === 'empty') throw badRequest('This chart is empty, so there is nothing to publish yet.');
  // The samples' licences ask for credit. An upload's file name is nobody else's business.
  const source = dataset.owner_id === null ? { name: dataset.name, credit: dataset.source } : null;
  await tx.query(
    `INSERT INTO publications (viz_id, slug, name, state, chart) VALUES ($1,$2,$3,$4,$5)
     ON CONFLICT (viz_id) DO UPDATE SET name = excluded.name, state = excluded.state, chart = excluded.chart, published_at = now()`,
    [viz.id, randomBytes(16).toString('base64url'), viz.name, JSON.stringify(state), JSON.stringify(publicChart(viz.name, state, view, dataset.profile, source))],
  );
}

/** The address dies with the row: publishing again makes a new one. */
export async function unpublish(tx: Queryable, vizId: string): Promise<void> {
  await tx.query('DELETE FROM publications WHERE viz_id = $1', [vizId]);
}

export async function findPublication(q: Queryable, vizId: string, name: string, state: VizState): Promise<Publication | null> {
  const [row] = await q.query('SELECT slug, name, state, published_at FROM publications WHERE viz_id = $1', [vizId]);
  if (!row) return null;
  return {
    slug: row.slug,
    publishedAt: new Date(row.published_at).toISOString(),
    current: row.name === name && isDeepStrictEqual(row.state, state),
  };
}

export async function readPublic(q: Queryable, slug: string): Promise<PublicChart> {
  const [row] = await q.query('SELECT chart, published_at FROM publications WHERE slug = $1', [slug]);
  if (!row) throw notFound();
  return { ...row.chart, publishedAt: new Date(row.published_at).toISOString() };
}
