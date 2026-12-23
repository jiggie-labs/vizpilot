import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { applyActions, defaultState, getChartSpec, parseActions } from '../vizkit/src/index';
import { parseUpload } from './datasets/parse';
import { prepare } from './datasets/store';
import type { Db } from './db';
import { insertMessage, insertStep } from './viz/store';

/** data/ beside server/ in the source, and dist/data beside dist/server in the build. */
export const DATA_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../data');

const datasetList = z.array(z.object({
  id: z.string(), file: z.string(), name: z.string(), description: z.string().default(''), source: z.string().nullish(), license: z.string().nullish(),
}));

const example = z.object({
  id: z.string(), name: z.string(), description: z.string().default(''), datasetId: z.string(), chartType: z.string(),
  steps: z.array(z.object({
    by: z.enum(['user', 'agent']).default('user'), actions: z.array(z.unknown()).default([]),
    user: z.string().optional(), assistant: z.string().optional(),
  })).default([]),
});

const why = (error: unknown) => (error instanceof Error ? error.message : String(error));
/** The team's own limits don't apply to the files we ship. */
const NO_LIMITS = { maxRows: 1_000_000, maxColumns: 100 };

async function seedDatasets(db: Db, dir: string) {
  let list: z.infer<typeof datasetList>;
  try {
    list = datasetList.parse(JSON.parse(await readFile(path.join(dir, 'datasets/index.json'), 'utf8')));
  } catch (error) {
    console.warn(`No sample datasets loaded: ${why(error)}`);
    return;
  }
  for (const item of list) {
    try {
      const table = parseUpload(item.file, await readFile(path.join(dir, 'datasets', item.file)), NO_LIMITS);
      const { profile, rows, data } = prepare(table);
      const source = [item.source, item.license].filter(Boolean).join(' · ') || null;
      await db.query(
        `INSERT INTO datasets (id, owner_id, name, description, source, row_count, column_count, profile, data)
         VALUES ($1,NULL,$2,$3,$4,$5,$6,$7,$8)
         ON CONFLICT (id) DO UPDATE SET name = $2, description = $3, source = $4, row_count = $5, column_count = $6, profile = $7, data = $8
         WHERE datasets.owner_id IS NULL`,
        [item.id, item.name, item.description, source, rows.length, table.columns.length, JSON.stringify(profile), data],
      );
    } catch (error) {
      console.warn(`Sample dataset ${item.id} skipped: ${why(error)}`);
    }
  }
}

async function seedExample(db: Db, seed: z.infer<typeof example>) {
  await db.transaction(async (tx) => {
    const [dataset] = await tx.query('SELECT profile FROM datasets WHERE id = $1 AND owner_id IS NULL', [seed.datasetId]);
    if (!dataset) throw new Error(`there is no sample dataset ${seed.datasetId}`);
    const spec = getChartSpec(seed.chartType);
    let state = defaultState(seed.chartType, dataset.profile);
    const [row] = await tx.query(
      `INSERT INTO visualizations (id, owner_id, dataset_id, name, description, chart_type) VALUES ($1,NULL,$2,$3,$4,$5)
       ON CONFLICT (id) DO UPDATE SET dataset_id = $2, name = $3, description = $4, rev = visualizations.rev + 1
       WHERE visualizations.owner_id IS NULL RETURNING id`,
      [seed.id, seed.datasetId, seed.name, seed.description, seed.chartType],
    );
    if (!row) throw new Error('that id belongs to a user');
    await tx.query('DELETE FROM steps WHERE viz_id = $1', [seed.id]);
    await tx.query('DELETE FROM chat_messages WHERE viz_id = $1', [seed.id]);
    await insertStep(tx, seed.id, 0, state, `Started as a ${spec.name.toLowerCase()}`, 'user', []);
    let head = 0;
    for (const [i, entry] of seed.steps.entries()) {
      let added: number[] = [];
      if (entry.actions.length) {
        try {
          const actions = parseActions(entry.actions);
          const result = applyActions(state, actions, dataset.profile);
          state = result.state;
          await insertStep(tx, seed.id, ++head, state, result.summary, entry.by, actions);
          added = [head];
        } catch (error) {
          console.warn(`Example ${seed.id}, entry ${i + 1} skipped: ${why(error)}`);
          continue;
        }
      }
      if (entry.user) await insertMessage(tx, seed.id, 'user', entry.user);
      if (entry.assistant) await insertMessage(tx, seed.id, 'assistant', entry.assistant, added);
    }
    await tx.query('UPDATE visualizations SET head = $2, chart_type = $3 WHERE id = $1', [seed.id, head, state.chartType]);
  });
}

/** Puts the shared datasets and examples in place. Safe to run at every start; a bad file is logged and skipped. */
export async function seed(db: Db, dir: string = DATA_DIR): Promise<void> {
  await seedDatasets(db, dir);
  const files = await readdir(path.join(dir, 'examples')).catch(() => [] as string[]);
  for (const file of files.filter((f) => f.endsWith('.json')).sort()) {
    try {
      await seedExample(db, example.parse(JSON.parse(await readFile(path.join(dir, 'examples', file), 'utf8'))));
    } catch (error) {
      console.warn(`Example ${file} skipped: ${why(error)}`);
    }
  }
}
