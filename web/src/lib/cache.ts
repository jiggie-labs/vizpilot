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
// Looked up on each call, not once: who answers depends on whether anyone is signed in.
const rows = promiseCache<Row[]>((id) => api.rows(id));
const datasets = promiseCache<DatasetDetail>((id) => api.dataset(id));
/** Keyed by id and updatedAt: only used for thumbnails. */
const vizs = promiseCache<Visualization>((id) => api.viz(id));

export const getRows = (datasetId: string) => rows.get(datasetId);
export const getDataset = (id: string) => datasets.get(id);
export const getVizForThumb = (id: string, updatedAt: string) => vizs.get(id, `${id}@${updatedAt}`);

const PREFIX = 'vizpilot:v:';
export const USER_KEY = 'vizpilot:user';
const MOVED_KEY = 'vizpilot:moved';
const RETURN_KEY = 'vizpilot:return';

/** Where guest work went when it moved into the account, for addresses that still name it. */
export function rememberMoved(ids: Record<string, string>) {
  try { sessionStorage.setItem(MOVED_KEY, JSON.stringify({ ...readMoved(), ...ids })); } catch { /* blocked */ }
}
function readMoved(): Record<string, string> {
  try { return JSON.parse(sessionStorage.getItem(MOVED_KEY) ?? '{}'); } catch { return {}; }
}
export const movedTo = (id: string): string | undefined => readMoved()[id];
export const afterMove = (path: string) => path.replace(/local-[0-9a-f-]{36}/g, (id) => movedTo(id) ?? id);

/** A sign-in with Google or GitHub leaves the app, so the way back is kept here. */
export function keepReturnPath(path: string) {
  try { sessionStorage.setItem(RETURN_KEY, path); } catch { /* blocked */ }
}
export function takeReturnPath(): string | null {
  try {
    const path = sessionStorage.getItem(RETURN_KEY);
    sessionStorage.removeItem(RETURN_KEY);
    return path && path.startsWith('/') && !path.startsWith('//') && location.pathname === '/' ? afterMove(path) : null;
  } catch { return null; }
}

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

export function clearCaches({ keepUser = false } = {}) {
  rows.clear(); datasets.clear(); vizs.clear();
  try {
    for (const key of Object.keys(localStorage)) if (key.startsWith(PREFIX)) localStorage.removeItem(key);
    if (!keepUser) localStorage.removeItem(USER_KEY);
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
