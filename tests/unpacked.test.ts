/** Rows are far larger unpacked than the file they came from: that is bounded, and reading them never holds the whole text. */
import { gunzipSync, gzipSync } from 'node:zlib';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MAX_UNPACKED_MB, parseUpload, unpackedSize } from '../shared/parse';
import { prepare } from '../server/datasets/prepare';
import { parseRows, unpacked } from '../server/datasets/unpack';
import { newViz, setup, signUp, visitor } from './helpers';

const LIMITS = { maxRows: 50_000, maxColumns: 20 };
const letters = (n: number, c = 'n') => Array.from({ length: n }, (_, i) => `${c.repeat(97)}${i}`);
/** About a megabyte of file, whose names are written again on every row. */
const repeating = (names: string[], rows: number) => Buffer.from(`${names.join(',')}\n${`1${','.repeat(names.length - 1)}\n`.repeat(rows)}`);

describe('the unpacked size of a file', () => {
  it('is limited, however small the file', () => {
    const file = repeating(letters(20), 50_000);
    expect(file.length).toBeLessThan(1.1 * 1024 * 1024);
    expect(() => parseUpload('a.csv', file, LIMITS)).toThrow(`would take 102 MB, because every row repeats the column names. The limit is ${MAX_UNPACKED_MB} MB`);
    expect(parseUpload('a.csv', repeating(letters(20), 45_000), LIMITS).rows).toHaveLength(45_000);
    // Other alphabets take more bytes for each character.
    expect(() => parseUpload('a.csv', repeating(letters(20, 'д'), 30_000), LIMITS)).toThrow('every row repeats');
  });

  it('is counted close to what is stored', () => {
    const cells = ['plain', 'é', '漢字', '😀', '"quoted"', 'back\\slash', 'line\nbreak', '\u0001', ''];
    const table = { columns: ['a', 'Ünï 漢', 'c"d'], rows: cells.map((v) => ({ a: v, 'Ünï 漢': v, 'c"d': 'x' })) };
    const stored = gunzipSync(prepare(table).data).length;
    expect(Math.abs(unpackedSize(table) - stored)).toBeLessThan(stored * 0.05);
  });
});

const TRICKY = ['}', '{"}', '\\', '\\"}', 'a"', '],[', 'line\nbreak', 'é漢😀', '', '}'.repeat(50)];
const table = (count: number) => ({ columns: ['a}', 'b'], rows: Array.from({ length: count }, (_, i) => ({ 'a}': TRICKY[i % TRICKY.length]!, b: `t${i}` })) });

async function* bytes(data: Buffer, size: number) {
  for (let at = 0; at < data.length; at += size) yield data.subarray(at, at + size);
}
const collect = async (from: AsyncIterable<Buffer>) => {
  const pieces: Buffer[] = [];
  for await (const piece of from) pieces.push(piece);
  return Buffer.concat(pieces).toString('utf8');
};

describe('stored rows', () => {
  it('come back the same, in however many members and pieces', async () => {
    for (const count of [1, 1999, 2000, 2001, 4000, 4001]) {
      const { data, rows } = prepare(table(count));
      expect(await parseRows(data), String(count)).toEqual(rows);
      expect(JSON.parse(gunzipSync(data).toString('utf8'))).toEqual(rows);
    }
    const { data, rows } = prepare(table(4100));
    for (const size of [1, 2, 3, 7, 1000]) expect(JSON.parse(await collect(unpacked(bytes(data, size)))), String(size)).toEqual(rows);
  });

  it('saved by earlier releases are read too: on one line, or a row to a line', async () => {
    const rows = [...table(30_000).rows, { 'a}': 'x'.repeat(2_000_000), b: 'longer than a batch' }];
    for (const text of [JSON.stringify(rows), `[\n${rows.map((r) => JSON.stringify(r)).join(',\n')}\n]`]) {
      expect(await parseRows(gzipSync(text))).toEqual(rows);
    }
  });

  it('that are cut short are an error', async () => {
    const { data } = prepare(table(5000));
    await expect(parseRows(data.subarray(0, data.length - 20))).rejects.toThrow();
  });
});

describe('rows that are sent', () => {
  let t: Awaited<ReturnType<typeof setup>>;
  afterEach(() => t.db.close());

  it('are the stored ones, past the limit too, and are not sent again to a browser that has them', async () => {
    t = await setup();
    const ann = await signUp(t.app, 'ann@example.com');
    const made = (await ann.upload('a.csv', 'a,b\n1,x\n')).body.dataset;
    // Saved before there was a limit, and more than one fetch from the database, packed.
    const rows = Array.from({ length: 3000 }, (_, i) => ({ a: i, b: Array.from({ length: 30 }, (_, j) => Math.sin(i * 31 + j).toString(36)).join('') }));
    const data = gzipSync(JSON.stringify(rows));
    expect(data.length).toBeGreaterThan(600_000);
    await t.db.query('UPDATE datasets SET data = $2 WHERE id = $1', [made.id, data]);
    const url = `/api/datasets/${made.id}/rows`;
    const sent = await Promise.all([ann.get(url), ann.get(url), ann.get(url)]);
    for (const res of sent) {
      expect(res.status).toBe(200);
      expect(res.headers['content-type']).toContain('application/json');
      expect(res.body.rows).toEqual(rows);
    }
    const again = await ann.get(url).set('If-None-Match', sent[0]!.headers.etag!);
    expect(again.status).toBe(304);
    expect((await ann.get('/api/account/export')).text).toContain(JSON.stringify(rows.slice(0, 2)).slice(0, -1));
    expect((await visitor(t.app).get('/api/samples/datasets/ds-sales/rows')).body.rows).toHaveLength(8);
    expect((await visitor(t.app).get(`/api/samples/datasets/${made.id}/rows`)).status).toBe(404);
  });
});

describe('a failure', () => {
  let t: Awaited<ReturnType<typeof setup>>;
  afterEach(() => t.db.close());

  it('to fetch rows is never to be kept by the browser, at either query', async () => {
    t = await setup();
    const ann = await signUp(t.app, 'ann@example.com');
    const made = (await ann.upload('a.csv', 'a,b\n1,x\n')).body.dataset;
    const query = t.db.query.bind(t.db);
    let failing = '';
    t.db.query = (async (sql: string, params?: unknown[]) => {
      if (failing && sql.includes(failing)) throw new Error('the database is away');
      return query(sql, params);
    }) as typeof t.db.query;
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    for (const [url, kept] of [[`/api/datasets/${made.id}/rows`, 'private, max-age=86400'], ['/api/samples/datasets/ds-sales/rows', 'public, max-age=300']] as const) {
      for (failing of ['md5(data)', 'substring(data']) {
        const res = await ann.get(url);
        expect(res.status, `${url} ${failing}`).toBe(500);
        expect(res.headers['cache-control']).toBe('no-store');
        // Not the data's tag, which is a quoted hash.
        expect(res.headers.etag ?? '').not.toMatch(/^"/);
      }
      failing = '';
      const good = await ann.get(url);
      expect(good.headers['cache-control']).toBe(kept);
      const again = await ann.get(url).set('If-None-Match', good.headers.etag!);
      expect([again.status, again.headers['cache-control']]).toEqual([304, kept]);
    }
    quiet.mockRestore();
  });
});

describe('publishing while the rows are waited for', () => {
  let t: Awaited<ReturnType<typeof setup>>;
  afterEach(() => t.db.close());

  it('holds no database connection, and publishes nothing if the chart changed meanwhile', async () => {
    t = await setup();
    const ann = await signUp(t.app, 'ann@example.com');
    const viz = await newViz(ann);
    const query = t.db.query.bind(t.db);
    let asked!: () => void;
    let release!: () => void;
    const reached = new Promise<void>((resolve) => (asked = resolve));
    const gate = new Promise<void>((resolve) => (release = resolve));
    t.db.query = (async (sql: string, params?: unknown[]) => {
      if (sql.startsWith('SELECT data FROM datasets')) {
        asked();
        await gate;
      }
      return query(sql, params);
    }) as typeof t.db.query;

    const published = ann.post(`/api/visualizations/${viz.id}/publish`, { rev: viz.rev }).then((r) => r);
    await reached;
    // The in-memory database has one connection for everything, so these answer only if publishing holds none.
    expect((await visitor(t.app).get('/api/health')).status).toBe(200);
    const changed = await ann.post(`/api/visualizations/${viz.id}/actions`, { rev: viz.rev, actions: [{ type: 'group_by', column: 'product' }] });
    expect(changed.status).toBe(200);
    release();
    const refused = await published;
    expect([refused.status, refused.body.error.code]).toEqual([409, 'stale']);
    expect(await t.db.query('SELECT 1 FROM publications')).toHaveLength(0);
    const now = changed.body.visualization;
    expect((await ann.post(`/api/visualizations/${viz.id}/publish`, { rev: now.rev })).body.visualization.published).toBe(true);
  }, 20_000);
});
