import { randomUUID } from 'node:crypto';
import type { ChatMessage, Step, Visualization, VisualizationSummary } from '../../shared/api';
import { applyActions, VizError } from 'vizkit';
import { MAX_STEPS } from '../../shared/parse';
import type { VizAction, VizState } from 'vizkit';
import { findDataset, toDataset } from '../datasets/store';
import type { DbRow, Queryable } from '../db';
import { forbidden, notFound } from '../http/errors';
import { findPublication } from './publish';

const SUMMARY = `SELECT v.*, d.name AS dataset_name, (SELECT count(*) FROM steps s WHERE s.viz_id = v.id) AS step_count,
  EXISTS (SELECT 1 FROM publications p WHERE p.viz_id = v.id) AS published
  FROM visualizations v JOIN datasets d ON d.id = v.dataset_id`;

const iso = (value: unknown) => new Date(value as string).toISOString();

export const toSummary = (row: DbRow): VisualizationSummary => ({
  id: row.id,
  name: row.name,
  datasetId: row.dataset_id,
  datasetName: row.dataset_name,
  chartType: row.chart_type,
  example: row.owner_id === null,
  description: row.description,
  stepCount: Number(row.step_count),
  published: row.published,
  updatedAt: iso(row.updated_at),
});

const toStep = (row: DbRow): Step => ({
  index: row.idx, state: row.state, summary: row.summary, by: row.by, actions: row.actions, createdAt: iso(row.created_at),
});

export const toMessage = (row: DbRow): ChatMessage => ({
  id: row.id, role: row.role, content: row.content, steps: row.steps, stepsDiscarded: row.steps_discarded, createdAt: iso(row.created_at),
});

export async function listVisualizations(q: Queryable, userId: string): Promise<VisualizationSummary[]> {
  const rows = await q.query(
    `${SUMMARY} WHERE v.owner_id IS NULL OR v.owner_id = $1
     ORDER BY (v.owner_id IS NOT NULL), CASE WHEN v.owner_id IS NULL THEN v.id END, v.updated_at DESC`,
    [userId],
  );
  return rows.map(toSummary);
}

/** An example or the user's own. Anything else looks like it doesn't exist. */
export async function findViz(q: Queryable, id: string, userId: string, lock = false): Promise<DbRow> {
  const where = 'WHERE id = $1 AND (owner_id IS NULL OR owner_id = $2)';
  const [locked] = await q.query(`SELECT id FROM visualizations ${where}${lock ? ' FOR UPDATE' : ''}`, [id, userId]);
  if (!locked) throw notFound();
  const [row] = await q.query(`${SUMMARY} WHERE v.id = $1`, [id]);
  // Deleted between the two, with its account or by itself.
  if (!row) throw notFound();
  return row;
}

/** The same, for a change: examples can't be changed. */
export async function findOwnViz(q: Queryable, id: string, userId: string, lock = false): Promise<DbRow> {
  const row = await findViz(q, id, userId, lock);
  if (row.owner_id === null) throw forbidden('Examples are read-only. Copy it first, then change your copy.');
  return row;
}

export async function listSteps(q: Queryable, vizId: string): Promise<Step[]> {
  return (await q.query('SELECT * FROM steps WHERE viz_id = $1 ORDER BY idx', [vizId])).map(toStep);
}

export async function listChat(q: Queryable, vizId: string): Promise<ChatMessage[]> {
  return (await q.query('SELECT * FROM chat_messages WHERE viz_id = $1 ORDER BY seq', [vizId])).map(toMessage);
}

export async function fullViz(q: Queryable, id: string, userId: string): Promise<Visualization> {
  const row = await findViz(q, id, userId);
  const dataset = toDataset(await findDataset(q, row.dataset_id, userId));
  const steps = await listSteps(q, id);
  if (!steps[row.head]) throw notFound();
  return {
    ...toSummary(row),
    dataset,
    steps,
    head: row.head,
    state: steps[row.head]!.state,
    rev: row.rev,
    chat: await listChat(q, id),
    publication: await findPublication(q, id, row.name, steps[row.head]!.state),
  };
}

export async function insertStep(q: Queryable, vizId: string, idx: number, state: VizState, summary: string, by: 'user' | 'agent', actions: VizAction[]) {
  await q.query('INSERT INTO steps (viz_id, idx, state, summary, by, actions) VALUES ($1,$2,$3,$4,$5,$6)', [
    vizId, idx, JSON.stringify(state), summary, by, JSON.stringify(actions),
  ]);
}

export async function insertMessage(q: Queryable, vizId: string, role: 'user' | 'assistant', content: string, steps: number[] = []): Promise<ChatMessage> {
  const [row] = await q.query(
    'INSERT INTO chat_messages (id, viz_id, role, content, steps) VALUES ($1,$2,$3,$4,$5) RETURNING *',
    [randomUUID(), vizId, role, content, JSON.stringify(steps)],
  );
  return toMessage(row!);
}

/** Moves the head, keeping the chain. Returns the new rev. */
export async function setHead(q: Queryable, vizId: string, head: number, state: VizState): Promise<number> {
  const [row] = await q.query(
    'UPDATE visualizations SET head = $2, chart_type = $3, rev = rev + 1, updated_at = now() WHERE id = $1 RETURNING rev',
    [vizId, head, state.chartType],
  );
  return row!.rev;
}

export async function bumpRev(q: Queryable, vizId: string): Promise<number> {
  const [row] = await q.query('UPDATE visualizations SET rev = rev + 1, updated_at = now() WHERE id = $1 RETURNING rev', [vizId]);
  return row!.rev;
}

/**
 * Applies actions as one new step after the head. Later steps are deleted first: there are no branches.
 * `viz` must have been found with a lock in this transaction. Throws VizError, saving nothing, if an action can't be done.
 */
export async function appendStep(tx: Queryable, viz: DbRow, userId: string, actions: VizAction[], by: 'user' | 'agent') {
  const { profile } = await findDataset(tx, viz.dataset_id, userId);
  const [current] = await tx.query('SELECT state FROM steps WHERE viz_id = $1 AND idx = $2', [viz.id, viz.head]);
  // The first step is number 0, so this allows MAX_STEPS changes after it.
  if (viz.head >= MAX_STEPS) {
    throw new VizError(`This chart has ${MAX_STEPS.toLocaleString('en-US')} steps, the most it can keep. Go back to an earlier step to carry on from there.`);
  }
  const { state, summary } = applyActions(current!.state, actions, profile);
  const dropped = await tx.query('DELETE FROM steps WHERE viz_id = $1 AND idx > $2 RETURNING idx', [viz.id, viz.head]);
  if (dropped.length) {
    await tx.query(
      `UPDATE chat_messages SET steps_discarded = true WHERE viz_id = $1
       AND EXISTS (SELECT 1 FROM jsonb_array_elements_text(steps) AS s(i) WHERE s.i::int > $2)`,
      [viz.id, viz.head],
    );
  }
  const index: number = viz.head + 1;
  await insertStep(tx, viz.id, index, state, summary, by, actions);
  const rev = await setHead(tx, viz.id, index, state);
  return { index, state, summary, rev, profile };
}
