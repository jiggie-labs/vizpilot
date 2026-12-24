/** What the security pass fixed. */
import { connect } from 'node:net';
import type { AddressInfo } from 'node:net';
import Papa from 'papaparse';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { profileDataset } from 'vizkit';
import { createApp } from '../server/app';
import { loadRows } from '../server/datasets/store';
import { parseUpload } from '../shared/parse';
import { cookieFrom, newViz, SALES, setup, signUp, visitor } from './helpers';

let t: Awaited<ReturnType<typeof setup>>;
afterEach(async () => {
  vi.restoreAllMocks();
  await t?.db.close();
});

/** Makes every query take as long as one to a database across a network, so that requests really overlap. */
function slowDown(ms = 25) {
  const query = t.db.query.bind(t.db);
  vi.spyOn(t.db, 'query').mockImplementation(async (sql, params) => {
    await new Promise((resolve) => setTimeout(resolve, ms));
    return query(sql, params);
  });
}

const limits = { maxRows: 50_000, maxColumns: 20 };
const parse = (name: string, text: string | Buffer) => parseUpload(name, Buffer.from(text), limits);
const MB = 1024 * 1024;

describe('uploads', () => {
  it('stop being read at the row limit', () => {
    expect(() => parse('a.csv', `a\n${'1\n'.repeat(5 * MB)}`)).toThrow('more than 50,000 rows');
    expect(() => parse('a.json', `[${'{},'.repeat(3 * MB)}{}]`)).toThrow('more than 50,000 rows');
    expect(() => parse('a.json', '['.repeat(5 * MB))).toThrow('array of flat objects');
    expect(() => parse('a.csv', `a\n${'x,'.repeat(5 * MB)}`)).toThrow('too many values');
    expect(() => parse('a.json', `[{${'"a":1,'.repeat(MB)}"a":1}]`)).toThrow('too many columns');
  });

  it('still take what is inside the limits, whatever is in the strings', () => {
    expect(parse('a.json', '[{"a":"[[{{,,,,\\"","b":1}]').rows).toEqual([{ a: '[[{{,,,,"', b: '1' }]);
    expect(parse('a.csv', `a,b\n${'1,2\n'.repeat(50_000)}`).rows).toHaveLength(50_000);
    expect(parse('a.csv', 'a,b\r1,2\r').rows).toEqual([{ a: '1', b: '2' }]);
    expect(parse('a.tsv', 'a\tb\n"x\ny"\t2\n').rows).toEqual([{ a: 'x\ny', b: '2' }]);
  });

  it('take very long cells as text, without slowing down', () => {
    const cells = [`${'1'.repeat(9999)}x`, `${' '.repeat(9998)}x.`, `a${' '.repeat(9997)}a`, `(${' '.repeat(9997)}x`];
    const rows = Array.from({ length: 200 }, (_, i) => ({ a: cells[i % 4] }));
    const started = Date.now();
    expect(profileDataset(rows, ['a']).columns[0]!.type).toBe('category');
    // Minutes, before the fix.
    expect(Date.now() - started).toBeLessThan(2000);
  });

  it('take a moment whatever the line endings', () => {
    const started = Date.now();
    expect(() => parse('a.csv', '\r'.repeat(2 * MB))).toThrow('too many empty lines');
    expect(() => parse('a.csv', 'a\r'.repeat(2 * MB))).toThrow('more than 50,000 rows');
    // Tens of seconds, before the fix.
    expect(Date.now() - started).toBeLessThan(2000);
  });

  it('are refused before Papa builds anything, when a row would be vast or a quote is out of place', () => {
    const papa = vi.spyOn(Papa, 'parse');
    expect(() => parse('a.csv', `x\n"${'a"'.repeat(1000)}`)).toThrow('quote that is never closed');
    expect(() => parse('a.csv', `h\n${'"\n",'.repeat(20_000)}`)).toThrow('too many values');
    expect(() => parse('a.csv', `a\r${'x,'.repeat(20_000)}`)).toThrow('too many values');
    expect(() => parse('a.csv', `h\n"${'a'.repeat(2 * MB)}"\n`)).toThrow('cell that is too long');
    expect(papa).not.toHaveBeenCalled();
  });

  it('refuse files that are not text, whatever they are called', () => {
    for (const start of ['PK\u0003\u0004', '%PDF-1.7', '\u001f\u008b']) {
      expect(() => parse('a.csv', Buffer.from(`${start}a,b\n1,2\n`, 'latin1'))).toThrow('isn’t a text file');
    }
    expect(() => parse('a.csv', 'a,b\n1,\u00002\n')).toThrow('isn’t a text file');
  });
});

describe('password reset', () => {
  it('writes no link or token to any log, and makes none that nobody can receive', async () => {
    t = await setup({ config: { production: true } });
    await signUp(t.app, 'ann@example.com');
    const written: string[] = [];
    for (const method of ['log', 'warn', 'error', 'info'] as const) vi.spyOn(console, method).mockImplementation((...a) => void written.push(a.join(' ')));
    const res = await visitor(t.app).post('/api/auth/forgot', { email: 'ann@example.com' });
    expect(res.body).toEqual({ ok: true });
    expect(written.join('\n')).not.toMatch(/token|https:/);
    expect(await t.db.query('SELECT 1 FROM password_resets')).toHaveLength(0);
  });
});

describe('signing in with Google', () => {
  it('doesn’t hand an account to someone because another person registered its address first', async () => {
    t = await setup({ config: { google: { clientId: 'id', clientSecret: 'secret' } } });
    const first = await signUp(t.app, 'victim@example.com');
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => Response.json(
      String(url).includes('token') ? { access_token: 'at' } : { sub: '9', email: 'victim@example.com', email_verified: true, name: 'V' },
    ));
    const start = await request(t.app).get('/api/auth/oauth/google/start');
    const state = new URL(start.headers.location!).searchParams.get('state');
    const back = await request(t.app).get(`/api/auth/oauth/google/callback?code=c&state=${state}`).set('Cookie', cookieFrom(start));
    expect(back.headers.location).toBe('/login?error=oauth_use_password');
    expect(String(back.headers['set-cookie'])).not.toContain('vp_session');
    expect(await t.db.query('SELECT 1 FROM oauth_accounts')).toHaveLength(0);
    expect((await first.get('/api/auth/me')).body.user.id).toBe(first.id);
  });
});

describe('rate limits', () => {
  it('are counted in the database, so another instance and a restart see them', async () => {
    t = await setup({ config: { loginLimits: { perAddress: 100, perLogin: 2, windowMs: 60_000 } } });
    const other = createApp({ db: t.db, config: t.config });
    const attempt = (app = t.app) => visitor(app).post('/api/auth/login', { email: 'x@example.com', password: 'wrong-password' });
    expect((await attempt()).status).toBe(401);
    expect((await attempt()).status).toBe(401);
    expect((await attempt(other)).status).toBe(429);
    const rows = await t.db.query('SELECT key FROM rate_limits');
    expect(rows.length).toBeGreaterThan(0);
    expect(JSON.stringify(rows)).not.toMatch(/x@example|127\.0\.0\.1|::1/);
    // A window that has run out starts again.
    await t.db.query(`UPDATE rate_limits SET reset_at = now() - interval '1 second'`);
    expect((await attempt()).status).toBe(401);
  });
});

describe('the guest assistant', () => {
  const chart = JSON.stringify({ datasetId: 'local-1', name: 'M', chartType: 'bar', head: 0, steps: [] });
  const send = (file: string) => request(t.app).post('/api/guest/chat').set('X-Requested-With', 'vizpilot')
    .field('message', 'group by product').field('chart', chart).attach('file', Buffer.from(file), 'mine.csv');

  it('limits attempts that fail, without using up a free message', async () => {
    t = await setup();
    const nextMinute = () => t.db.query(`DELETE FROM rate_limits WHERE key LIKE 'guest-chat:%'`);
    for (let i = 0; i < 10; i++) {
      await nextMinute();
      expect((await send('a\n"')).status).toBe(400);
    }
    await nextMinute();
    expect((await send('a\n"')).status).toBe(429);
    expect((await request(t.app).get('/api/guest/chat')).body.remaining).toBe(2);
  });

  it('keeps telling a guest with none left to sign up, however often they ask', async () => {
    t = await setup();
    await send('a,b\nx,1\n').expect(200);
    await send('a,b\nx,1\n').expect(200);
    for (let i = 0; i < 12; i++) {
      await t.db.query(`DELETE FROM rate_limits WHERE key LIKE 'guest-chat:%'`);
      expect((await send('a,b\nx,1\n')).body.error.code).toBe('guest_limit');
    }
  });

  it('keeps nothing of a guest’s file in memory after the turn', async () => {
    let id = '';
    t = await setup({ agents: { async reply({ userId }) {
      id = (await t.db.query('SELECT id FROM datasets WHERE owner_id = $1', [userId]))[0]!.id;
      return 'Seen.';
    } } });
    await send('a,b\nx,1\n').expect(200);
    expect(id).not.toBe('');
    // Its row is gone, so rows can only come from the cache.
    await expect(loadRows(t.db, t.db, id)).rejects.toMatchObject({ status: 404 });
  });

  it('gives up on a message that is too slow to arrive, and frees its place', async () => {
    t = await setup({ config: { guestUploadMs: 300 } });
    const server = t.app.listen(0);
    await new Promise((resolve) => server.once('listening', resolve));
    const { port } = server.address() as AddressInfo;
    const slow = () => new Promise<string>((resolve) => {
      const socket = connect(port, '127.0.0.1', () => socket.write(
        'POST /api/guest/chat HTTP/1.1\r\nHost: x\r\nX-Requested-With: vizpilot\r\nContent-Type: multipart/form-data; boundary=b\r\nContent-Length: 5000\r\n\r\n--b\r\n',
      ));
      let answer = '';
      socket.on('data', (data) => { answer += data; });
      socket.on('close', () => resolve(answer));
      setTimeout(() => socket.destroy(), 3000);
    });
    const answers = await Promise.all([slow(), slow(), slow()]);
    for (const answer of answers) expect(answer).toMatch(/^HTTP\/1\.1 408/);
    const next = await request(server).post('/api/guest/chat').set('X-Requested-With', 'vizpilot')
      .field('message', 'group by product').field('chart', JSON.stringify({ datasetId: 'ds-sales', name: 'M', chartType: 'bar', head: 0, steps: [] }));
    server.closeAllConnections();
    server.close();
    expect(next.status).toBe(200);
  });
});

describe('a person’s limits', () => {
  it('hold when requests arrive together', async () => {
    t = await setup();
    const ann = await signUp(t.app, 'ann@example.com');
    await t.db.query(
      `INSERT INTO datasets (id, owner_id, name, row_count, column_count, profile, data)
       SELECT 'd' || n, $1, 'x', 0, 0, '{}', ''::bytea FROM generate_series(1, 29) AS n`,
      [ann.id],
    );
    slowDown();
    const statuses = (await Promise.all([1, 2, 3, 4].map(() => ann.upload('a.csv', SALES)))).map((r) => r.status).sort();
    expect(statuses).toEqual([200, 409, 409, 409]);
  });
});

describe('the server under load', () => {
  async function listening() {
    const server = t.app.listen(0);
    await new Promise((resolve) => server.once('listening', resolve));
    return { server, port: (server.address() as AddressInfo).port };
  }

  it('gets the assistant’s places back when a guest hangs up', async () => {
    t = await setup();
    slowDown();
    const { server, port } = await listening();
    const head = `POST /api/guest/chat HTTP/1.1\r\nHost: x\r\nX-Requested-With: vizpilot\r\nContent-Type: multipart/form-data; boundary=b\r\nContent-Length: 5000\r\n\r\n--b\r\n`;
    // Some while the allowance is being looked up, some in the middle of the upload.
    for (const wait of [5, 5, 5, 5, 200, 200, 200, 200]) {
      const socket = connect(port, '127.0.0.1');
      await new Promise((resolve) => socket.once('connect', resolve));
      await new Promise((resolve) => socket.write(head, resolve));
      await new Promise((resolve) => setTimeout(resolve, wait));
      socket.destroy();
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
    const res = await request(server).post('/api/guest/chat').set('X-Requested-With', 'vizpilot')
      .field('message', 'group by product').field('chart', JSON.stringify({ datasetId: 'ds-sales', name: 'M', chartType: 'bar', head: 0, steps: [] }));
    server.closeAllConnections();
    server.close();
    expect(res.status).toBe(200);
  });

  it('keeps one account from holding every live-update stream', async () => {
    t = await setup();
    const ann = await signUp(t.app, 'ann@example.com');
    const viz = await newViz(ann);
    const { server, port } = await listening();
    const open = () => new Promise<{ status: number; close: () => void }>((resolve) => {
      const controller = new AbortController();
      void fetch(`http://127.0.0.1:${port}/api/visualizations/${viz.id}/events`, { headers: { Cookie: ann.cookie }, signal: controller.signal })
        .then((r) => resolve({ status: r.status, close: () => controller.abort() }));
    });
    const streams = [];
    for (let i = 0; i < 9; i++) streams.push(await open());
    expect(streams.map((s) => s.status)).toEqual([200, 200, 200, 200, 200, 200, 200, 200, 429]);
    streams[0]!.close();
    await new Promise((resolve) => setTimeout(resolve, 100));
    const again = await open();
    expect(again.status).toBe(200);
    [...streams, again].forEach((s) => s.close());
    server.closeAllConnections();
    server.close();
  });
});

describe('headers', () => {
  it('allow inline styles only where the charts need them', async () => {
    t = await setup();
    const res = await request(t.app).get('/api/health');
    const policy = res.headers['content-security-policy']!;
    expect(policy).toContain("style-src 'self';");
    expect(policy).toContain("script-src 'self';");
    expect(policy).toContain("script-src-attr 'none'");
    expect(policy).not.toContain('unsafe-eval');
    expect(res.headers['permissions-policy']).toContain('camera=()');
  });
});
