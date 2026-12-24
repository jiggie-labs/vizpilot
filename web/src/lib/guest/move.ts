/**
 * Brings a guest's work into the account they signed in to. It only adds: nothing in the account is changed. A local copy
 * goes only after the server has answered that it has it, and the server saves each thing once however often it is sent.
 */
import { ApiError, errorMessage, server } from '../api';
import { guestDb } from './db';
import { isLocal, type LocalDataset, type LocalFile, type LocalViz } from './store';

export interface Moved {
  charts: number;
  datasets: number;
  /** Still only in this browser, and why. */
  left: number;
  problem: string | null;
  /** Local id to account id. */
  ids: Record<string, string>;
}

/** How many charts and uploads are waiting in this browser. */
export async function guestWork(): Promise<number> {
  const db = await guestDb();
  return (await db.all('vizs')).length + (await db.all('datasets')).length;
}

const claim = async (store: 'datasets' | 'vizs', id: string, userId: string) =>
  (await guestDb()).update<{ id: string; claimedBy?: string }>(store, id, (v) => (v ? { ...v, claimedBy: userId } : undefined));

async function move(userId: string): Promise<Moved> {
  const db = await guestDb();
  const mine = (x: { claimedBy?: string }) => !x.claimedBy || x.claimedBy === userId;
  const datasets = (await db.all<LocalDataset>('datasets')).filter(mine).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  // Oldest first, so that the account lists them in the same order.
  const vizs = (await db.all<LocalViz>('vizs')).filter(mine).sort((a, b) => a.updatedAt.localeCompare(b.updatedAt));
  const moved: Moved = { charts: 0, datasets: 0, left: 0, problem: null, ids: {} };
  const keep = (e: unknown) => {
    // Signed out again: nothing more can be saved.
    if (e instanceof ApiError && e.status === 401) throw e;
    moved.problem ??= errorMessage(e);
  };

  // All of it is this account's from here on, sent or not, so that a failure never leaves some for the next person.
  for (const d of datasets) await claim('datasets', d.id, userId);
  for (const v of vizs) await claim('vizs', v.id, userId);

  for (const dataset of datasets) {
    try {
      const file = await db.get<LocalFile>('files', dataset.id);
      if (!file) continue;
      moved.ids[dataset.id] = (await server.upload(new File([file.bytes], file.filename), dataset.name, dataset.id)).id;
      moved.datasets++;
    } catch (e) { keep(e); }
  }

  for (const viz of vizs) {
    const datasetId = isLocal(viz.datasetId) ? moved.ids[viz.datasetId] : viz.datasetId;
    if (!datasetId) continue;
    try {
      const saved = await server.importViz({
        // A chart changed since it was last sent is sent as a new one, so that the changes aren't lost.
        clientId: `${viz.id}:${viz.rev}`,
        datasetId, name: viz.name, chartType: viz.steps[0]!.state.chartType, head: viz.head,
        steps: viz.steps.slice(1).map((s) => ({ by: s.by, actions: s.actions })),
        exampleId: viz.exampleId, keepChat: viz.chat.length > 0, keptSteps: viz.keptSteps,
      });
      moved.ids[viz.id] = saved.id;
      moved.charts++;
      // Unless another tab changed it meanwhile.
      await db.update<LocalViz>('vizs', viz.id, (v) => (v && v.rev === viz.rev ? null : undefined));
    } catch (e) { keep(e); }
  }

  const stillUsed = new Set((await db.all<LocalViz>('vizs')).map((v) => v.datasetId));
  for (const { id } of datasets) {
    if (moved.ids[id] && !stillUsed.has(id)) await db.write([{ store: 'datasets', delete: id }, { store: 'files', delete: id }]);
  }
  moved.left = (await db.all<LocalViz>('vizs')).filter(mine).length + (await db.all<LocalDataset>('datasets')).filter(mine).length;
  return moved;
}

let running: Promise<Moved> | null = null;

/** One at a time: a second call while the first runs gets the same answer. */
export function moveGuestWork(userId: string): Promise<Moved> {
  running ??= move(userId).finally(() => { running = null; });
  return running;
}

/** Deletes what couldn't be moved. */
export async function discardGuestWork(): Promise<void> {
  const db = await guestDb();
  for (const store of ['vizs', 'datasets', 'files'] as const) {
    await db.write((await db.all<{ id: string }>(store)).map((x) => ({ store, delete: x.id })));
  }
}
