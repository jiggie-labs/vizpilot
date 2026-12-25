/** Large uploads are read in a process of their own: the same results, one at a time, and a failure costs only that upload. */
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { gunzipSync, gzipSync } from 'node:zlib';
import { build } from 'esbuild';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { parseUpload } from '../server/datasets/parse';
import { prepare } from '../server/datasets/prepare';
import { loadRows } from '../server/datasets/store';
import { createReader, type Prepared } from '../server/datasets/reader';
import { SALES, setup, signUp } from './helpers';

const LIMITS = { maxRows: 50_000, maxColumns: 20 };
const root = fileURLToPath(new URL('..', import.meta.url));
const samples = path.join(root, 'data/datasets');
/** Every file is large, to a reader told so. */
const apart = { inlineBytes: 0 };

/** Enough text cells to need far more than the small heaps below. */
const big = Buffer.from(['a,b,c,d,e,f,g,h', ...Array.from({ length: 40_000 }, (_, i) => Array.from({ length: 8 }, (_, c) => `cell ${i} ${c}`).join(','))].join('\n'));

const inline = (name: string, bytes: Buffer): Prepared => {
  const table = parseUpload(name, bytes, LIMITS);
  const { profile, rows, data } = prepare(table);
  return { profile, data, rowCount: rows.length, columnCount: table.columns.length };
};
const plain = ({ data, profile, ...rest }: Prepared) => ({ ...rest, profile: JSON.stringify(profile), rows: gunzipSync(data).toString('utf8') });

let dir: string;
let built: URL;
let faulty: URL;
beforeAll(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'vizpilot-reader-'));
  // As `npm run build` makes it. Inside the project, so that it finds the packages left out of the bundle.
  const outfile = path.join(root, 'node_modules/.vizpilot-test/parse-child.js');
  await build({
    entryPoints: [path.join(root, 'server/datasets/parse-child.ts')], outfile, bundle: true, platform: 'node', format: 'esm', packages: 'external',
    alias: { vizkit: path.join(root, 'vizkit/src/index.ts') },
  });
  built = pathToFileURL(outfile);
  // Stands in for a reader that goes wrong, as the file's name says.
  await writeFile(path.join(dir, 'faulty.mjs'), `
    process.once('message', ({ filename }) => {
      if (filename.startsWith('crash')) process.exit(1);
      if (filename.startsWith('full')) process.abort();
      if (filename.startsWith('empty')) return process.send({ ok: true }, () => process.disconnect());
      if (filename.startsWith('killed')) process.kill(process.pid, 'SIGKILL');
      if (filename.startsWith('hang')) return setInterval(() => {}, 1000);
      process.send({ ok: true, profile: { rowCount: 1, columns: [] }, rowCount: 1, columnCount: 1, data: new Uint8Array([1]) }, () => process.disconnect());
    });
  `);
  faulty = pathToFileURL(path.join(dir, 'faulty.mjs'));
});
afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
  await rm(path.join(root, 'node_modules/.vizpilot-test'), { recursive: true, force: true });
});

describe('a file read apart', () => {
  it('gives the same profile and rows as one read by the server, for every sample, from source and from the build', async () => {
    const source = createReader(apart);
    const bundle = createReader({ ...apart, script: built });
    const names = (await readdir(samples)).filter((n) => n.endsWith('.csv'));
    expect(names.length).toBeGreaterThan(5);
    for (const name of names) {
      const bytes = await readFile(path.join(samples, name));
      const limits = { maxRows: 1_000_000, maxColumns: 100 };
      const table = parseUpload(name, bytes, limits);
      const { profile, rows, data } = prepare(table);
      const here = plain({ profile, data, rowCount: rows.length, columnCount: table.columns.length });
      expect(plain(await source(name, bytes, limits)), name).toEqual(here);
      expect(plain(await bundle(name, bytes, limits)), name).toEqual(here);
    }
  }, 120_000);

  it('is refused in the same words, with the same status', async () => {
    const read = createReader(apart);
    for (const [name, text] of [['a.csv', 'a,b\n"never closed'], ['a.csv', ''], ['a.txt', 'a\n1'], ['a.json', '{'], ['a.csv', `${'a,'.repeat(30)}a\n1`]] as const) {
      let expected: unknown;
      try { inline(name, Buffer.from(text)); } catch (e) { expected = e; }
      expect(expected).toBeDefined();
      const { status, code, message } = expected as { status: number; code: string; message: string };
      await expect(read(name, Buffer.from(text), LIMITS)).rejects.toMatchObject({ status, code, message });
    }
  });

  it('that needs too much memory fails alone, and the next one is read', async () => {
    const read = createReader({ script: built, heapMb: 24, inlineBytes: 1000 });
    await expect(read('big.csv', big, LIMITS)).rejects.toMatchObject({ status: 413, message: expect.stringContaining('more memory') });
    const next = Buffer.from(`a,b\n${'1,2\n'.repeat(1000)}`);
    expect((await read('next.csv', next, LIMITS)).rowCount).toBe(1000);
  });

  it('that crashes, is killed or takes too long fails alone, and the next one is read', async () => {
    const read = createReader({ ...apart, script: faulty, timeoutMs: 3000 });
    const file = Buffer.alloc(5_000_000, 'a');
    await expect(read('crash.csv', file, LIMITS)).rejects.toMatchObject({ status: 500, message: 'The file could not be read. Please try again.' });
    // The container was full, which may be no fault of the file. A full heap of its own is.
    await expect(read('killed.csv', file, LIMITS)).rejects.toMatchObject({ status: 429, code: 'busy' });
    await expect(read('full.csv', file, LIMITS)).rejects.toMatchObject({ status: 413 });
    // An answer that says all is well and brings no rows.
    await expect(read('empty.csv', file, LIMITS)).rejects.toMatchObject({ status: 500 });
    await expect(read('hang.csv', file, LIMITS)).rejects.toMatchObject({ status: 408 });
    expect((await read('fine.csv', file, LIMITS)).rowCount).toBe(1);
    await expect(createReader({ ...apart, script: new URL('./no-such-file.mjs', faulty) })('a.csv', file, LIMITS)).rejects.toMatchObject({ status: 500 });
  });

  it('waits its turn in a short line, and past that the server says it is busy', async () => {
    const read = createReader({ ...apart, script: faulty, waiting: 2 });
    const done: string[] = [];
    const send = (name: string) => read(name, Buffer.from('x'), LIMITS).then(() => done.push(name), (e) => done.push(`${name} ${e.status}`));
    await Promise.all(['1', 'crash-2', '3', '4'].map(send));
    // The fourth is turned away at once; the others are read in the order they came, a failure among them or not.
    expect(done).toEqual(['4 429', '1', 'crash-2 500', '3']);
    await send('5');
    expect(done.at(-1)).toBe('5');
  });

  it('leaves the server free to answer meanwhile', async () => {
    const read = createReader({ script: built });
    let longest = 0;
    let last = Date.now();
    const tick = setInterval(() => {
      longest = Math.max(longest, Date.now() - last);
      last = Date.now();
    }, 20);
    const result = await read('big.csv', big, LIMITS);
    clearInterval(tick);
    expect(result.rowCount).toBe(40_000);
    expect(longest).toBeLessThan(500);
  });
});

describe('rows that were stored', () => {
  const stored = (data: Buffer) => ({ query: async () => [{ data }], exec: async () => {} }) as never;

  it('come back the same, a slice at a time or in one go, with other work in between', async () => {
    const tricky = ['line\nbreak', 'return\r', '],\n[', 'comma,', '"quoted"', 'é\u2028', ''];
    for (const count of [1, 2, 1999, 2000, 2001, 4000, 4001]) {
      const { data, rows } = prepare({ columns: ['a', 'b'], rows: Array.from({ length: count }, (_, i) => ({ a: tricky[i % tricky.length]!, b: String(i) })) });
      expect(await loadRows({}, stored(data), 'd'), String(count)).toEqual(rows);
      expect(JSON.parse(gunzipSync(data).toString('utf8'))).toEqual(rows);
    }
    // As an earlier release packed them: all on one line.
    const old = [{ a: 1 }, { a: 2 }];
    expect(await loadRows({}, stored(gzipSync(JSON.stringify(old))), 'd')).toEqual(old);
  });

  it('are unpacked once when asked for together', async () => {
    const { data } = prepare({ columns: ['a'], rows: Array.from({ length: 5000 }, (_, i) => ({ a: String(i) })) });
    const db = {};
    let turns = 0;
    const count = setImmediate(function again() { turns++; if (turns < 1000) setImmediate(again); });
    const [one, two] = await Promise.all([loadRows(db, stored(data), 'd'), loadRows(db, stored(data), 'd')]);
    clearImmediate(count);
    expect(one).toBe(two);
    // Others had a turn while it was read.
    expect(turns).toBeGreaterThan(1);
  });
});

describe('uploads read apart', () => {
  let t: Awaited<ReturnType<typeof setup>>;
  afterEach(() => t.db.close());

  const CHART = { datasetId: 'local-1', name: 'Mine', chartType: 'bar', head: 0, steps: [], exampleId: null, chat: [] };
  const guest = (name: string, file = SALES, ip = '203.0.113.7') =>
    request(t.app).post('/api/guest/chat').set('X-Requested-With', 'vizpilot').set('X-Forwarded-For', ip)
      .field('message', 'group by product').field('chart', JSON.stringify(CHART)).attach('file', Buffer.from(file), name);

  it('are saved for an account and answered for a guest', async () => {
    t = await setup({ config: { reader: apart } });
    const ann = await signUp(t.app, 'ann@example.com');
    const uploaded = await ann.upload('sales.csv', SALES).expect(200);
    expect(uploaded.body.dataset).toMatchObject({ rowCount: 8, columnCount: 4 });
    expect((await ann.get(`/api/datasets/${uploaded.body.dataset.id}/rows`)).body.rows[0]).toEqual({ region: 'North', product: 'Apples', units: 10, price: 1.5 });
    const answer = await guest('mine.csv').expect(200);
    expect(answer.body.visualization).toMatchObject({ head: 1, state: { chartType: 'grouped_bar' } });
  });

  it('give back a guest’s place however the reading ends', async () => {
    t = await setup({ config: { reader: { ...apart, script: faulty, timeoutMs: 1500 } } });
    // More failures than there are places, each from an address of its own.
    for (const [i, name] of ['crash.csv', 'killed.csv', 'hang.csv', 'crash.csv', 'crash.csv'].entries()) {
      const res = await guest(name, SALES, `198.51.100.${i}`);
      // Never for want of a place.
      expect(res.body.error.message, name).not.toContain('assistant is busy');
      expect([408, 429, 500]).toContain(res.status);
    }
    const [row] = await t.db.query('SELECT count(*) AS n FROM users');
    expect(Number(row!.n)).toBe(0);
  });

  it('tell an account to try again when the line is full', async () => {
    t = await setup({ config: { reader: { ...apart, script: faulty, waiting: 0, timeoutMs: 2000 } } });
    const ann = await signUp(t.app, 'ann@example.com');
    const slow = ann.upload('hang.csv', SALES).then((r) => r.status);
    await new Promise((resolve) => setTimeout(resolve, 500));
    const refused = await ann.upload('second.csv', SALES);
    expect(refused.status).toBe(429);
    expect(refused.body.error).toEqual({ code: 'busy', message: 'The server is busy reading other files. Please try again in a moment.' });
    expect(await slow).toBe(408);
  });
});
