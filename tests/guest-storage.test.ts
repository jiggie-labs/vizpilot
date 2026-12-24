/** A browser whose database is missing or full. */
import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it, vi } from 'vitest';

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); vi.resetModules(); });

describe('a guest’s storage', () => {
  it('keeps work in memory, and says so, when the browser gives no database', async () => {
    vi.stubGlobal('indexedDB', undefined);
    const { guestDb, lasting } = await import('../web/src/lib/guest/db');
    expect(await lasting()).toBe(false);
    const db = await guestDb();
    await db.write([{ store: 'vizs', put: { id: 'a' } }]);
    expect(await db.all('vizs')).toEqual([{ id: 'a' }]);
  });

  it('says when the browser is full', async () => {
    const { guestDb, StorageFull } = await import('../web/src/lib/guest/db');
    const db = await guestDb();
    vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(() => { throw new DOMException('full', 'QuotaExceededError'); });
    await expect(db.write([{ store: 'vizs', put: { id: 'a' } }])).rejects.toBeInstanceOf(StorageFull);
  });
});
