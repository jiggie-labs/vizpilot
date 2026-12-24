/**
 * A guest's work, in IndexedDB: an upload can be 10 MB, far more than localStorage takes. A browser that gives no database
 * (blocked, or some private windows) gets one in memory, and `lasting()` says so.
 */
export type StoreName = 'datasets' | 'files' | 'vizs';
const STORES: StoreName[] = ['datasets', 'files', 'vizs'];
const NAME = 'vizpilot-guest';

export type Write = { store: StoreName } & ({ put: { id: string } } | { delete: string });

export class StorageFull extends Error {
  constructor() {
    super('This browser has no room left to save that. Delete some charts or datasets, or sign up to keep your work in an account.');
  }
}

interface Box {
  lasting: boolean;
  get<T>(store: StoreName, id: string): Promise<T | undefined>;
  all<T>(store: StoreName): Promise<T[]>;
  write(writes: Write[]): Promise<void>;
  /** Reads and writes in one go, so that two tabs can't undo each other. `change` returns null to delete, undefined to leave. */
  update<T extends { id: string }>(store: StoreName, id: string, change: (now: T | undefined) => T | null | undefined): Promise<void>;
}

const full = (error: unknown) => ((error as { name?: string } | null)?.name === 'QuotaExceededError' ? new StorageFull() : error);

function indexed(db: IDBDatabase): Box {
  const run = <T>(stores: StoreName[], mode: IDBTransactionMode, work: (t: IDBTransaction, fail: (e: unknown) => void) => () => T) =>
    new Promise<T>((resolve, reject) => {
      const t = db.transaction(stores, mode);
      let thrown: unknown;
      const fail = (e: unknown) => { thrown = e; t.abort(); };
      let result: () => T;
      t.oncomplete = () => resolve(result());
      t.onabort = () => reject(full(thrown ?? t.error ?? new Error('The browser could not save.')));
      try { result = work(t, fail); } catch (e) { fail(e); }
    });
  return {
    lasting: true,
    get: <T>(store: StoreName, id: string) => run([store], 'readonly', (t) => { const r = t.objectStore(store).get(id); return () => r.result as T | undefined; }),
    all: <T>(store: StoreName) => run([store], 'readonly', (t) => { const r = t.objectStore(store).getAll(); return () => r.result as T[]; }),
    // A transaction over no stores is an error.
    write: async (writes) => {
      if (!writes.length) return;
      await run([...new Set(writes.map((w) => w.store))], 'readwrite', (t) => {
        for (const w of writes) if ('put' in w) t.objectStore(w.store).put(w.put); else t.objectStore(w.store).delete(w.delete);
        return () => {};
      });
    },
    update: <T extends { id: string }>(store: StoreName, id: string, change: (now: T | undefined) => T | null | undefined) =>
      run([store], 'readwrite', (t, fail) => {
        const s = t.objectStore(store);
        const read = s.get(id);
        read.onsuccess = () => {
          try {
            const next = change(read.result as T | undefined);
            if (next === null) s.delete(id); else if (next) s.put(next);
          } catch (e) { fail(e); }
        };
        return () => {};
      }),
  };
}

function memory(): Box {
  const maps: Record<StoreName, Map<string, any>> = { datasets: new Map(), files: new Map(), vizs: new Map() };
  const put = (store: StoreName, value: { id: string }) => void maps[store].set(value.id, structuredClone(value));
  return {
    lasting: false,
    get: async (store, id) => structuredClone(maps[store].get(id)),
    all: async (store) => structuredClone([...maps[store].values()]),
    write: async (writes) => { for (const w of writes) if ('put' in w) put(w.store, w.put); else maps[w.store].delete(w.delete); },
    update: async (store, id, change) => {
      const next = change(structuredClone(maps[store].get(id)));
      if (next === null) maps[store].delete(id); else if (next) put(store, next);
    },
  };
}

let box: Promise<Box> | null = null;

export function guestDb(): Promise<Box> {
  box ??= new Promise<Box>((resolve) => {
    try {
      const request = indexedDB.open(NAME, 1);
      request.onupgradeneeded = () => { for (const s of STORES) request.result.createObjectStore(s, { keyPath: 'id' }); };
      request.onsuccess = () => {
        const db = request.result;
        // Another tab has a newer version: let it upgrade, and open again next time.
        db.onversionchange = () => { db.close(); box = null; };
        resolve(indexed(db));
      };
      request.onerror = () => resolve(memory());
    } catch {
      resolve(memory());
    }
  });
  return box;
}

export const lasting = async () => (await guestDb()).lasting;
