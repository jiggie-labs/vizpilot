/** In-memory caches (gone on reload) and the localStorage mirror of visualizations. All cleared when the user changes. */
import type { Row, Visualization } from '../../../shared/api';
import { api, type DatasetDetail } from './api';

function promiseCache<T>(load: (id: string) => Promise<T>) {
  const map = new Map<string, Promise<T>>();
  return {
    get(id: string, key = id): Promise<T> {
      let p = map.get(key);
      if (!p) {
        p = load(id);
        map.set(key, p);
        p.catch(() => map.delete(key));
      }
      return p;
    },
    clear: () => map.clear(),
  };
}

/** Rows and profiles never change after upload, so an id is a safe key. */
const rows = promiseCache<Row[]>(api.rows);
const datasets = promiseCache<DatasetDetail>(api.dataset);
/** Keyed by id and updatedAt: only used for thumbnails. */
const vizs = promiseCache<Visualization>(api.viz);

export const getRows = (datasetId: string) => rows.get(datasetId);
export const getDataset = (id: string) => datasets.get(id);
export const getVizForThumb = (id: string, updatedAt: string) => vizs.get(id, `${id}@${updatedAt}`);

const PREFIX = 'vizpilot:v:';
const USER_KEY = 'vizpilot:user';

export function readMirror(id: string): Visualization | null {
  try {
    const v = JSON.parse(localStorage.getItem(PREFIX + id) ?? 'null') as Visualization | null;
    return v && v.id === id && v.state && v.dataset?.profile && Array.isArray(v.steps) && Array.isArray(v.chat) ? v : null;
  } catch { return null; }
}
export function writeMirror(v: Visualization) {
  try { localStorage.setItem(PREFIX + v.id, JSON.stringify(v)); } catch { /* full or blocked: only a speed-up */ }
}
export function dropMirror(id: string) {
  try { localStorage.removeItem(PREFIX + id); } catch { /* blocked */ }
}

export function clearCaches() {
  rows.clear(); datasets.clear(); vizs.clear();
  try {
    for (const key of Object.keys(localStorage)) if (key.startsWith(PREFIX)) localStorage.removeItem(key);
    localStorage.removeItem(USER_KEY);
  } catch { /* blocked */ }
}

/** Another person signed in on this browser: forget what the last one saw. */
export function claimCaches(userId: string) {
  try {
    if (localStorage.getItem(USER_KEY) === userId) return;
    clearCaches();
    localStorage.setItem(USER_KEY, userId);
  } catch { /* blocked */ }
}
