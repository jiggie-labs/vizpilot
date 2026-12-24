import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { applyActions, defaultState, getChartSpec, parseActions } from 'vizkit';
import { findDataset } from '../datasets/store';
import type { Queryable } from '../db';
import { badRequest } from '../http/errors';
import { insertStep } from './store';

export const vizName = z.string().trim().min(1).max(120).refine((s) => !s.includes('\u0000'), 'has characters that can’t be used');

const text = z.string().max(8000).transform((s) => s.replace(/\u0000/g, ''));

/** A chart as a guest's browser keeps it. Only what was done is taken: the states are worked out again here. */
export const browserChart = z.object({
  datasetId: z.string().max(100),
  name: vizName,
  chartType: z.string().max(50),
  head: z.number().int().min(0),
  steps: z.array(z.object({ by: z.enum(['user', 'agent']), actions: z.array(z.unknown()).min(1).max(20) })).max(1000),
  /** The example it was copied from, for its description. */
  exampleId: z.string().max(100).nullable().default(null),
  /** The conversation so far: the example's, and any messages the guest sent. */
  chat: z.array(z.object({
    role: z.enum(['user', 'assistant']), content: text, steps: z.array(z.number().int().min(0)).max(100), stepsDiscarded: z.boolean(),
  })).max(200).default([]),
});

export type BrowserChart = z.infer<typeof browserChart>;

/** Saves a browser's chart as this user's. `tx` must be a transaction. */
export async function restoreChart(tx: Queryable, userId: string, vizId: string, chart: BrowserChart): Promise<void> {
  if (chart.head > chart.steps.length) throw badRequest('There is no such step.');
  const spec = getChartSpec(chart.chartType);
  const dataset = await findDataset(tx, chart.datasetId, userId);
  let state = defaultState(chart.chartType, dataset.profile);
  const [example] = await tx.query('SELECT description FROM visualizations WHERE id = $1 AND owner_id IS NULL', [chart.exampleId ?? '']);
  await tx.query(
    'INSERT INTO visualizations (id, owner_id, dataset_id, name, description, chart_type) VALUES ($1,$2,$3,$4,$5,$6)',
    [vizId, userId, dataset.id, chart.name, example?.description ?? '', chart.chartType],
  );
  await insertStep(tx, vizId, 0, state, `Started as a ${spec.name.toLowerCase()}`, 'user', []);
  let head = state;
  for (const [i, step] of chart.steps.entries()) {
    const actions = parseActions(step.actions);
    const result = applyActions(state, actions, dataset.profile);
    state = result.state;
    await insertStep(tx, vizId, i + 1, state, result.summary, step.by, actions);
    if (i + 1 === chart.head) head = state;
  }
  await tx.query('UPDATE visualizations SET head = $2, chart_type = $3 WHERE id = $1', [vizId, chart.head, head.chartType]);
  for (const m of chart.chat) {
    await tx.query(
      'INSERT INTO chat_messages (id, viz_id, role, content, steps, steps_discarded) VALUES ($1,$2,$3,$4,$5,$6)',
      [randomUUID(), vizId, m.role, m.content, JSON.stringify(m.steps), m.stepsDiscarded],
    );
  }
}
