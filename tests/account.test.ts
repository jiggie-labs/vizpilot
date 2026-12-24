/** Account deletion, data export, sessions and the audit log. */
import { createHash, createHmac } from 'node:crypto';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AgentProvider } from '../server/agents/provider';
import { cookieFrom, newViz, PASSWORD, SALES, setup, signUp, visitor, type Client } from './helpers';

let t: Awaited<ReturnType<typeof setup>>;
afterEach(() => t.db.close());

const remove = (user: Client, body: object) =>
  request(t.app).delete('/api/account').set('X-Requested-With', 'vizpilot').set('Cookie', user.cookie).send(body);

/** One of everything an account can hold. */
async function fill(user: Client) {
  const dataset = (await user.upload('secret.csv', SALES, { clientId: 'local-1' })).body.dataset;
  const viz = (await user.post('/api/visualizations', { datasetId: dataset.id, chartType: 'bar' })).body.visualization;
  await user.post(`/api/visualizations/${viz.id}/chat`, { rev: viz.rev, message: 'group by product' }).expect(200);
  const now = (await user.get(`/api/visualizations/${viz.id}`)).body.visualization;
  const published = (await user.post(`/api/visualizations/${viz.id}/publish`, { rev: now.rev })).body.visualization;
  await newViz(user);
  await t.db.query(`INSERT INTO tool_calls (key, answer, user_id) VALUES ($1,'{}',$2)`, [`call-${user.id}`, user.id]);
  await t.db.query(`INSERT INTO oauth_accounts (provider, provider_user_id, user_id) VALUES ('google', $1, $2)`, [`g-${user.id}`, user.id]);
  await t.db.query(`INSERT INTO password_resets (token_hash, user_id, expires_at) VALUES ($1,$2, now() + interval '1 hour')`, [`reset-${user.id}`, user.id]);
  return { dataset, viz, slug: published.publication.slug as string };
}

const TABLES = ['users', 'sessions', 'password_resets', 'oauth_accounts', 'datasets', 'visualizations', 'steps', 'chat_messages', 'publications', 'agent_turns', 'imports', 'tool_calls'];
const everything = async () => Object.fromEntries(await Promise.all(TABLES.map(async (table) =>
  [table, (await t.db.query<{ row: string }>(`SELECT to_jsonb(x)::text AS row FROM ${table} x`)).map((r) => r.row).sort()])));

describe('deleting an account', () => {
  it('asks for the email address and the password', async () => {
    t = await setup();
    const ann = await signUp(t.app, 'ann@example.com');
    expect((await remove(ann, {})).status).toBe(400);
    expect((await remove(ann, { email: 'bo@example.com', password: PASSWORD })).body.error.code).toBe('not_confirmed');
    expect((await remove(ann, { email: 'ann@example.com' })).status).toBe(403);
    expect((await remove(ann, { email: 'ann@example.com', password: 'not-the-password' })).body.error.code).toBe('wrong_password');
    // Not from another site, and not without signing in.
    expect((await request(t.app).delete('/api/account').set('Cookie', ann.cookie).send({ email: 'ann@example.com', password: PASSWORD })).status).toBe(403);
    expect((await remove({ cookie: '' } as Client, { email: 'ann@example.com', password: PASSWORD })).status).toBe(401);
    expect(await t.db.query('SELECT 1 FROM users')).toHaveLength(1);
  });

  it('removes that person’s data and published links, and nobody else’s', async () => {
    t = await setup();
    const bo = await signUp(t.app, 'bo@example.com');
    const theirs = await fill(bo);
    const others = await everything();
    const ann = await signUp(t.app, 'ann@example.com');
    const mine = await fill(ann);
    // As the release before wrote them: nothing says whose.
    await t.db.query(`INSERT INTO tool_calls (key, answer, created_at) VALUES ('old', '{}', now() - interval '1 hour')`);
    await request(t.app).get(`/api/public/${mine.slug}`).expect(200);

    const res = await remove(ann, { email: ' Ann@Example.com ', password: PASSWORD });
    expect(res.status).toBe(200);
    expect(res.headers['clear-site-data']).toBe('"cache"');
    // Exactly what was there before she came.
    expect(await everything()).toEqual(others);
    await request(t.app).get(`/api/public/${mine.slug}`).expect(404);
    await request(t.app).get(`/api/public/${theirs.slug}`).expect(200);
    expect((await ann.get('/api/auth/me')).body.user).toBeNull();
    expect((await visitor(t.app).post('/api/auth/login', { email: 'ann@example.com', password: PASSWORD })).status).toBe(401);
    // The samples and examples are still there, and the log still says it happened.
    expect((await bo.get('/api/visualizations')).body.visualizations.some((v: { example: boolean }) => v.example)).toBe(true);
    expect(await t.db.query(`SELECT 1 FROM audit_log WHERE user_id = $1 AND action = 'account_deleted'`, [ann.id])).toHaveLength(1);
  });

  // PGlite runs one transaction at a time, so a deadlock can't happen here. What prevents it is the order.
  it('locks the account before anything that points at it, as everything that adds to one does', async () => {
    t = await setup();
    const ann = await signUp(t.app, 'ann@example.com');
    const viz = await newViz(ann);
    const transaction = t.db.transaction.bind(t.db);
    let statements: string[] = [];
    vi.spyOn(t.db, 'transaction').mockImplementation((work) => transaction((tx) => work({
      ...tx,
      query: (sql, params) => {
        statements.push(sql);
        return tx.query(sql, params);
      },
    })));
    const first = async (request: PromiseLike<{ status: number }>) => {
      statements = [];
      expect((await request).status).toBe(200);
      return statements[0];
    };
    const lock = 'SELECT id FROM users WHERE id = $1 FOR NO KEY UPDATE';
    expect(await first(ann.post(`/api/visualizations/${viz.id}/copy`))).toBe(lock);
    expect(await first(ann.post('/api/visualizations/import', { clientId: 'c', datasetId: 'ds-sales', name: 'M', chartType: 'bar', head: 0, steps: [] }))).toBe(lock);
    const [own] = (await ann.get('/api/visualizations')).body.visualizations.filter((v: { example: boolean }) => !v.example);
    const now = (await ann.get(`/api/visualizations/${own.id}`)).body.visualization;
    expect(await first(ann.post(`/api/visualizations/${own.id}/chat`, { rev: now.rev, message: 'group by product' }))).toBe(lock);
    expect(await first(remove(ann, { email: 'ann@example.com', password: PASSWORD }))).toBe(lock);
  });

  it('works for an account without a password, with the email typed', async () => {
    t = await setup();
    const ann = await signUp(t.app, 'ann@example.com');
    await t.db.query('UPDATE users SET password_hash = NULL');
    expect((await remove(ann, { email: 'ann@example.com' })).status).toBe(200);
  });
});

describe('data export', () => {
  it('gives a person everything of theirs and nothing of anyone else’s', async () => {
    t = await setup();
    const bo = await signUp(t.app, 'bo@example.com');
    const theirs = await fill(bo);
    const ann = await signUp(t.app, 'ann@example.com');
    const mine = await fill(ann);
    const res = await ann.get('/api/account/export');
    expect(res.status).toBe(200);
    expect(res.headers['content-disposition']).toContain('attachment');
    expect(res.headers['cache-control']).toBe('no-store');
    const data = JSON.parse(res.text);
    expect(data.account).toMatchObject({ id: ann.id, email: 'ann@example.com', hasPassword: true });
    expect(data.datasets).toHaveLength(1);
    expect(data.datasets[0].rows).toHaveLength(8);
    expect(data.datasets[0].columns).toEqual(['region', 'product', 'units', 'price']);
    expect(data.visualizations).toHaveLength(2);
    expect(data.visualizations[0].chat.map((m: { role: string }) => m.role)).toEqual(['user', 'assistant']);
    expect(data.visualizations[0].publication.url).toBe(`https://app.test/p/${mine.slug}`);
    expect(data.sessions).toHaveLength(1);
    expect(data.activity.map((a: { action: string }) => a.action)).toContain('published');
    for (const other of [bo.id, 'bo@example.com', theirs.slug, theirs.dataset.id, theirs.viz.id]) expect(res.text).not.toContain(other);
    expect(res.text).not.toContain('scrypt:');
    expect(res.text).not.toContain(ann.cookie.split('=')[1]);
    expect((await visitor(t.app).get('/api/account/export')).status).toBe(401);
  });
});

describe('sessions', () => {
  const FIREFOX = 'Mozilla/5.0 (Windows NT 10.0; rv:140.0) Gecko/20100101 Firefox/140.0';
  const login = async () => {
    const res = await visitor(t.app).post('/api/auth/login', { email: 'ann@example.com', password: PASSWORD }).set('User-Agent', FIREFOX);
    return visitor(t.app, cookieFrom(res));
  };

  it('are listed, ended one at a time, and ended everywhere', async () => {
    t = await setup();
    const ann = await signUp(t.app, 'ann@example.com');
    const bo = await signUp(t.app, 'bo@example.com');
    const phone = await login();
    const { sessions } = (await ann.get('/api/account/sessions')).body;
    expect(sessions).toHaveLength(2);
    expect(sessions.filter((s: { current: boolean }) => s.current)).toHaveLength(1);
    const other = sessions.find((s: { current: boolean }) => !s.current);
    expect(other.device).toBe('Firefox on Windows');
    const [stored] = await t.db.query('SELECT id FROM sessions WHERE left(id, 16) = $1', [other.id]);
    expect(JSON.stringify(sessions)).not.toContain(stored!.id);
    // Somebody else's can't be ended.
    expect((await bo.delete(`/api/account/sessions/${other.id}`)).status).toBe(404);
    expect((await ann.delete(`/api/account/sessions/${other.id}`)).status).toBe(200);
    expect((await phone.get('/api/account')).status).toBe(401);
    expect((await ann.get('/api/account')).status).toBe(200);

    const again = await login();
    expect((await ann.delete('/api/account/sessions')).status).toBe(200);
    expect((await ann.get('/api/account')).status).toBe(401);
    expect((await again.get('/api/account')).status).toBe(401);
    expect((await bo.get('/api/account')).status).toBe(200);
  });

  it('from before this release still work and can be ended', async () => {
    t = await setup();
    const ann = await signUp(t.app, 'ann@example.com');
    const older = await login();
    await t.db.query('UPDATE sessions SET created_at = NULL, device = NULL');
    expect((await older.get('/api/account')).status).toBe(200);
    const { sessions } = (await ann.get('/api/account/sessions')).body;
    expect(sessions).toHaveLength(2);
    expect(sessions[0]).toMatchObject({ device: null, signedInAt: null });
    expect((await ann.delete(`/api/account/sessions/${sessions.find((s: { current: boolean }) => !s.current).id}`)).status).toBe(200);
    expect((await older.get('/api/account')).status).toBe(401);
    expect((await ann.get('/api/account')).status).toBe(200);
  });
});

describe('the audit log', () => {
  it('holds account ids, fixed words and times, and nothing a person typed', async () => {
    t = await setup();
    const ann = await signUp(t.app, 'ann@example.com');
    await fill(ann);
    await visitor(t.app).post('/api/auth/login', { email: 'ann@example.com', password: 'a-wrong-password' });
    await visitor(t.app).post('/api/auth/login', { email: 'nobody@example.com', password: 'a-wrong-password' });
    await ann.post('/api/auth/logout');
    const rows = await t.db.query('SELECT * FROM audit_log ORDER BY id');
    expect(rows.map((r) => r.action)).toEqual(['signup', 'dataset_uploaded', 'published', 'login_failed', 'login_failed', 'logout']);
    expect(Object.keys(rows[0]!).sort()).toEqual(['action', 'at', 'id', 'user_id']);
    expect(rows.map((r) => r.user_id)).toEqual([ann.id, ann.id, ann.id, ann.id, null, ann.id]);
    expect(JSON.stringify(rows)).not.toMatch(/example|secret|Apples|password-|group by/);
  });
});

describe('the agent service’s tool calls', () => {
  const AGENTS = { url: 'https://agents.test', client: 'vizpilot', appKey: 'a'.repeat(40), passKey: 'p'.repeat(40) };

  it('keep a guest’s answers no longer than the message', async () => {
    const agents: AgentProvider = {
      async reply({ userId, orgId }) {
        const body = JSON.stringify({ arguments: { actions: [{ type: 'group_by', column: 'product' }] } });
        const b64 = (v: object) => Buffer.from(JSON.stringify(v)).toString('base64url');
        const now = Math.floor(Date.now() / 1000);
        const head = `${b64({ alg: 'HS256' })}.${b64({
          iss: 'agent-service', aud: 'vizpilot', iat: now, exp: now + 60, org: orgId, sub: userId, run: 'r', tool: 'change_chart', key: 'k1',
          body_sha256: createHash('sha256').update(body).digest('hex'),
        })}`;
        await request(t.app).post('/agent-tools/change_chart').set('Content-Type', 'application/json')
          .set('Authorization', `Bearer ${head}.${createHmac('sha256', AGENTS.passKey).update(head).digest('base64url')}`).send(body).expect(200);
        expect(await t.db.query('SELECT 1 FROM tool_calls WHERE user_id = $1', [userId])).toHaveLength(1);
        return 'Done.';
      },
    };
    t = await setup({ config: { agents: AGENTS }, agents });
    const res = await request(t.app).post('/api/guest/chat').set('X-Requested-With', 'vizpilot').field('message', 'group')
      .field('chart', JSON.stringify({ datasetId: 'ds-sales', name: 'M', chartType: 'bar', head: 0, steps: [] }));
    expect(res.status).toBe(200);
    expect(await t.db.query('SELECT 1 FROM tool_calls')).toHaveLength(0);
  });
});
