/**
 * The work of someone without an account: the same calls as the server's, answered in the browser. The samples and examples
 * come from the server's read-only routes. Publishing and the assistant need an account.
 */
import { applyActions, coerceRows, defaultState, getChartSpec, profileDataset, recommendCharts, type DatasetProfile, type VizAction } from 'vizkit';
import type { ChatMessage, Dataset, DatasetSummary, Step, UploadLimits, Visualization, VisualizationSummary, Row } from '../../../../shared/api';
import { MAX_DATASETS, MAX_STEPS, MAX_VISUALIZATIONS, ParseError, parseUpload } from '../../../../shared/parse';
import { ApiError, server, type Api } from '../api';
import { guestDb, StorageFull } from './db';

export interface LocalDataset extends Dataset {
  /** The account that has been sent this, so that leftovers never go to anyone else's. */
  claimedBy?: string;
}
export interface LocalFile {
  id: string;
  filename: string;
  /** As uploaded: the account reads it again, the same way. */
  bytes: ArrayBuffer;
  rows: Row[];
}
export interface LocalViz {
  id: string;
  datasetId: string;
  name: string;
  description: string;
  head: number;
  rev: number;
  steps: Step[];
  chat: ChatMessage[];
  updatedAt: string;
  exampleId: string | null;
  claimedBy?: string;
}

export const isLocal = (id: string) => id.startsWith('local-');
const newId = () => `local-${crypto.randomUUID()}`;
const now = () => new Date().toISOString();

const missing = () => new ApiError(404, 'not_found', 'Not found.', null);
/** An id this browser doesn't have is most likely an account's. */
export const needsAccount = (message = 'Sign up or sign in first.') => new ApiError(401, 'unauthorized', message, null);

/** Gives the browser's failures the shape of the server's. */
async function saving<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (e) {
    if (e instanceof StorageFull) throw new ApiError(507, 'storage_full', e.message, null);
    if (e instanceof ParseError) throw new ApiError(e.status, 'invalid', e.message, null);
    throw e;
  }
}

async function localDataset(id: string): Promise<LocalDataset> {
  const found = await (await guestDb()).get<LocalDataset>('datasets', id);
  if (!found) throw missing();
  return found;
}

async function datasetDetail(id: string) {
  if (!isLocal(id)) return server.sampleDataset(id).catch((e) => { throw e instanceof ApiError && e.status === 404 ? needsAccount() : e; });
  const { claimedBy: _, ...dataset } = await localDataset(id);
  return { dataset, recommendations: recommendCharts(dataset.profile) };
}

const published = null;

/** An example, read from the server. Any other id that isn't this browser's is most likely an account's. */
const example = (id: string) => server.example(id).catch((e) => { throw e instanceof ApiError && e.status === 404 ? needsAccount() : e; });

async function full(v: LocalViz): Promise<Visualization> {
  const { dataset } = await datasetDetail(v.datasetId);
  const state = v.steps[v.head]!.state;
  return {
    id: v.id, name: v.name, datasetId: v.datasetId, datasetName: dataset.name, chartType: state.chartType, example: false,
    description: v.description, stepCount: v.steps.length, published: false, updatedAt: v.updatedAt,
    dataset, steps: v.steps, head: v.head, state, rev: v.rev, chat: v.chat, publication: published,
  };
}

async function localViz(id: string): Promise<LocalViz> {
  const found = await (await guestDb()).get<LocalViz>('vizs', id);
  if (!found) throw missing();
  return found;
}

/** What the server needs to draw this chart for itself. */
export const asSent = (v: LocalViz, datasetId = v.datasetId) => ({
  datasetId, name: v.name, chartType: v.steps[0]!.state.chartType, head: v.head,
  steps: v.steps.slice(1).map((s) => ({ by: s.by, actions: s.actions })),
  exampleId: v.exampleId,
  chat: v.chat.slice(-200).map((m) => ({ role: m.role, content: m.content, steps: m.steps, stepsDiscarded: m.stepsDiscarded })),
});

/** Changes a chart. A stale `rev` gets the current one back, as from the server. */
async function change(id: string, rev: number | null, apply: (v: LocalViz) => LocalViz): Promise<Visualization> {
  let stale: LocalViz | null = null;
  let next: LocalViz | null = null;
  await saving(async () => (await guestDb()).update<LocalViz>('vizs', id, (v) => {
    if (!v) throw missing();
    if (rev !== null && v.rev !== rev) { stale = v; return undefined; }
    next = { ...apply(v), rev: v.rev + 1, updatedAt: now() };
    return next;
  }));
  if (stale) throw new ApiError(409, 'stale', 'This visualization changed somewhere else. It has been reloaded.', { visualization: await full(stale) });
  return full(next!);
}

async function room(store: 'datasets' | 'vizs', max: number, what: string) {
  if ((await (await guestDb()).all(store)).length >= max) throw new ApiError(409, 'limit', `You can keep at most ${max} ${what}. Delete one first.`, null);
}

async function add(v: LocalViz): Promise<Visualization> {
  await saving(async () => (await guestDb()).write([{ store: 'vizs', put: v }]));
  return full(v);
}

export function guestApi(limits: () => UploadLimits | null): Partial<Api> {
  return {
    datasets: async () => {
      const own = await (await guestDb()).all<LocalDataset>('datasets');
      const summaries: DatasetSummary[] = own.sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map(({ profile: _, claimedBy: __, ...d }) => d);
      return [...(await server.sampleDatasets()), ...summaries];
    },
    dataset: datasetDetail,
    rows: async (id) => {
      if (!isLocal(id)) return server.sampleRows(id);
      const file = await (await guestDb()).get<LocalFile>('files', id);
      if (!file) throw missing();
      return file.rows;
    },
    upload: (file, name) => saving(async () => {
      const max = limits();
      if (!max) throw new ApiError(0, 'network', "Can't reach the server. Check your connection and try again.", null);
      await room('datasets', MAX_DATASETS, 'datasets');
      if (file.size > max.maxBytes) throw new ParseError(413, 'That file is too large.');
      const bytes = await file.arrayBuffer();
      const table = parseUpload(file.name, new Uint8Array(bytes), max);
      const profile: DatasetProfile = profileDataset(table.rows, table.columns);
      const id = newId();
      const dataset: LocalDataset = {
        id, name: (name?.trim() || file.name.replace(/\.[a-z]+$/i, '') || 'Dataset').slice(0, 120), description: '', source: null, shared: false,
        rowCount: table.rows.length, columnCount: table.columns.length, createdAt: now(), profile,
      };
      const stored: LocalFile = { id, filename: file.name, bytes, rows: coerceRows(table.rows, profile) };
      await (await guestDb()).write([{ store: 'datasets', put: dataset }, { store: 'files', put: stored }]);
      return dataset;
    }),
    deleteDataset: async (id) => {
      if (!isLocal(id)) throw new ApiError(403, 'forbidden', 'The sample datasets can’t be deleted.', null);
      const db = await guestDb();
      if ((await db.all<LocalViz>('vizs')).some((v) => v.datasetId === id)) {
        throw new ApiError(409, 'in_use', 'A visualization uses this dataset. Delete the visualization first.', null);
      }
      await db.write([{ store: 'datasets', delete: id }, { store: 'files', delete: id }]);
      return { ok: true };
    },

    visualizations: async () => {
      const db = await guestDb();
      const names = new Map((await db.all<LocalDataset>('datasets')).map((d) => [d.id, d.name]));
      for (const d of await server.sampleDatasets()) names.set(d.id, d.name);
      const own: VisualizationSummary[] = (await db.all<LocalViz>('vizs')).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).map((v) => ({
        id: v.id, name: v.name, datasetId: v.datasetId, datasetName: names.get(v.datasetId) ?? '', chartType: v.steps[v.head]!.state.chartType,
        example: false, description: v.description, stepCount: v.steps.length, published: false, updatedAt: v.updatedAt,
      }));
      return [...(await server.examples()), ...own];
    },
    createViz: async ({ datasetId, chartType, name }) => {
      await room('vizs', MAX_VISUALIZATIONS, 'visualizations');
      const { dataset } = await datasetDetail(datasetId);
      const type = chartType ?? recommendCharts(dataset.profile)[0]?.chartType ?? 'bar';
      const spec = getChartSpec(type);
      const step: Step = {
        index: 0, state: defaultState(type, dataset.profile), summary: `Started as a ${spec.name.toLowerCase()}`, by: 'user', actions: [], createdAt: now(),
      };
      return add({
        id: newId(), datasetId, name: name ?? `${spec.name} of ${dataset.name}`.slice(0, 120), description: '', head: 0, rev: 1,
        steps: [step], chat: [], updatedAt: now(), exampleId: null,
      });
    },
    viz: async (id) => (isLocal(id) ? full(await localViz(id)) : example(id)),
    copyViz: async (id, name) => {
      await room('vizs', MAX_VISUALIZATIONS, 'visualizations');
      if (isLocal(id)) {
        const { claimedBy: _, ...source } = await localViz(id);
        return add({ ...source, id: newId(), name: name ?? `Copy of ${source.name}`.slice(0, 120), rev: 1, updatedAt: now() });
      }
      const source = await example(id);
      return add({
        id: newId(), datasetId: source.datasetId, name: name ?? source.name, description: source.description, head: source.head, rev: 1,
        steps: source.steps, chat: source.chat, updatedAt: now(), exampleId: source.id,
      });
    },
    renameViz: (id, name) => change(id, null, (v) => ({ ...v, name: name.trim().slice(0, 120) || v.name })),
    deleteViz: async (id) => {
      await (await guestDb()).write([{ store: 'vizs', delete: id }]);
      return { ok: true };
    },
    actions: async (id, rev, actions: VizAction[]) => {
      const { dataset } = await datasetDetail((await localViz(id)).datasetId);
      return change(id, rev, (v) => {
        // As many as an account takes, or the chart couldn't move into one.
        if (v.head >= MAX_STEPS) throw new ApiError(400, 'viz_error', `This chart has ${MAX_STEPS.toLocaleString('en-US')} steps, the most it can keep. Go back to an earlier step to carry on from there.`, null);
        const { state, summary } = applyActions(v.steps[v.head]!.state, actions, dataset.profile);
        const index = v.head + 1;
        const dropped = v.steps.length > index;
        return {
          ...v, head: index,
          steps: [...v.steps.slice(0, index), { index, state, summary, by: 'user', actions, createdAt: now() }],
          chat: dropped ? v.chat.map((m) => (m.steps.some((s) => s > v.head) ? { ...m, stepsDiscarded: true } : m)) : v.chat,
        };
      });
    },
    head: (id, rev, head) => change(id, rev, (v) => {
      if (!v.steps[head]) throw new ApiError(400, 'invalid', 'There is no such step.', null);
      return { ...v, head };
    }),
    clearChat: (id) => change(id, null, (v) => ({ ...v, chat: [] })),

    // A few messages are free. The chart goes along, and the upload it draws: nothing of it is kept on the server.
    chat: async (id, rev, message) => {
      const before = await localViz(id);
      // Before sending, so that an out-of-date copy doesn't use up a message.
      if (before.rev !== rev) throw new ApiError(409, 'stale', 'This visualization changed somewhere else. It has been reloaded.', { visualization: await full(before) });
      let file: File | null = null;
      if (isLocal(before.datasetId)) {
        const stored = await (await guestDb()).get<LocalFile>('files', before.datasetId);
        if (!stored) throw missing();
        file = new File([stored.bytes], stored.filename);
      }
      const { visualization } = await server.guestChat(message, asSent(before), file);
      let moved = false;
      let next = before;
      await saving(async () => (await guestDb()).update<LocalViz>('vizs', id, (v) => {
        if (!v || v.rev !== rev) { moved = true; return undefined; }
        next = {
          ...v, head: visualization.head, rev: v.rev + 1, updatedAt: now(), chat: visualization.chat,
          // Steps that didn't change keep their own times.
          steps: visualization.steps.map((s, i) => (v.steps[i] && JSON.stringify(v.steps[i]!.actions) === JSON.stringify(s.actions) ? v.steps[i]! : s)),
        };
        return next;
      }));
      // Not a 409: that would send the message again.
      if (moved) throw new ApiError(400, 'changed', 'The chart was changed in another tab while the assistant answered. Reload and ask again.', null);
      return full(next);
    },
    publish: async () => { throw needsAccount('Sign up or sign in to publish.'); },
    unpublish: async () => { throw needsAccount(); },
    // No server, no live updates.
    eventsUrl: () => '',
  };
}
