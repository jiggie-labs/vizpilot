import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { cookieFrom, PASSWORD, setup, signUp, visitor } from './helpers';

let t: Awaited<ReturnType<typeof setup>>;
beforeAll(async () => {
  t = await setup();
});
afterAll(() => t.db.close());

describe('sign in', () => {
  it('signs up, says who is signed in, and signs out', async () => {
    const res = await visitor(t.app).post('/api/auth/signup', { email: ' Ann@Example.com ', password: PASSWORD, name: 'Ann' });
    expect(res.status).toBe(200);
    expect(res.body.user).toMatchObject({ email: 'ann@example.com', name: 'Ann' });
    expect(String(res.headers['set-cookie'])).toMatch(/HttpOnly.*SameSite=Lax/i);
    const ann = visitor(t.app, cookieFrom(res));
    const me = await ann.get('/api/auth/me');
    expect(me.body).toMatchObject({ user: { email: 'ann@example.com' }, providers: { google: false, github: false, email: false } });
    const [session] = await t.db.query('SELECT id FROM sessions');
    expect(res.headers['set-cookie']![0]).not.toContain(session!.id);
    expect((await ann.post('/api/auth/logout')).body).toEqual({ ok: true });
    expect((await ann.get('/api/auth/me')).body.user).toBeNull();
    expect((await ann.get('/api/datasets')).status).toBe(401);
  });

  it('logs in only with the right password', async () => {
    await signUp(t.app, 'bo@example.com');
    const wrong = await visitor(t.app).post('/api/auth/login', { email: 'bo@example.com', password: 'nope-nope-nope' });
    expect(wrong.status).toBe(401);
    expect(wrong.body.error.code).toBe('wrong_credentials');
    expect((await visitor(t.app).post('/api/auth/login', { email: 'who@example.com', password: PASSWORD })).status).toBe(401);
    const right = await visitor(t.app).post('/api/auth/login', { email: 'BO@example.com', password: PASSWORD });
    expect(right.status).toBe(200);
  });

  it('checks the signup fields and refuses a taken address', async () => {
    const post = (body: object) => visitor(t.app).post('/api/auth/signup', body);
    expect((await post({ email: 'c@example.com', password: 'short', name: 'C' })).status).toBe(400);
    expect((await post({ email: 'not-an-email', password: PASSWORD, name: 'C' })).status).toBe(400);
    await signUp(t.app, 'c@example.com');
    expect((await post({ email: 'c@example.com', password: PASSWORD, name: 'C' })).body.error.code).toBe('email_taken');
  });

  it('refuses changes without X-Requested-With', async () => {
    const res = await request(t.app).post('/api/auth/login').send({ email: 'bo@example.com', password: PASSWORD });
    expect(res.status).toBe(403);
  });

  it('resets a password with a single-use link, ending the sessions', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const user = await signUp(t.app, 'dee@example.com');
    expect((await visitor(t.app).post('/api/auth/forgot', { email: 'nobody@example.com' })).body).toEqual({ ok: true });
    const res = await visitor(t.app).post('/api/auth/forgot', { email: 'dee@example.com' });
    // In the part after the #, which no server sees.
    const link = new URL(res.body.devLink);
    expect(link.search).toBe('');
    const token = new URLSearchParams(link.hash.slice(1)).get('token')!;
    const [row] = await t.db.query('SELECT token_hash FROM password_resets');
    expect(row!.token_hash).not.toBe(token);
    const reset = (password: string) => visitor(t.app).post('/api/auth/reset', { token, password });
    expect((await reset('a-brand-new-password')).body).toEqual({ ok: true });
    expect((await reset('another-password')).status).toBe(400);
    expect((await user.get('/api/auth/me')).body.user).toBeNull();
    expect((await visitor(t.app).post('/api/auth/login', { email: 'dee@example.com', password: 'a-brand-new-password' })).status).toBe(200);
    log.mockRestore();
  });

  it('limits failed sign-ins', async () => {
    const limited = await setup({ config: { loginLimits: { perAddress: 100, perLogin: 2, windowMs: 60_000 } } });
    const attempt = () => visitor(limited.app).post('/api/auth/login', { email: 'x@example.com', password: 'wrong-password' });
    await attempt();
    await attempt();
    expect((await attempt()).status).toBe(429);
    await limited.db.close();
  });
});

describe('OAuth', () => {
  it('signs in with a verified Google address, and finds the same account again', async () => {
    const o = await setup({ config: { google: { clientId: 'id', clientSecret: 'secret' } } });
    const start = await request(o.app).get('/api/auth/oauth/google/start');
    expect(start.status).toBe(302);
    const to = new URL(start.headers.location!);
    expect(to.searchParams.get('redirect_uri')).toBe('https://app.test/api/auth/oauth/google/callback');
    const state = to.searchParams.get('state')!;
    const fake = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => Response.json(
      String(url).includes('token') ? { access_token: 'at' } : { sub: '1', email: 'Gina@example.com', email_verified: true, name: 'G' },
    ));
    const bad = await request(o.app).get('/api/auth/oauth/google/callback?code=c&state=other').set('Cookie', cookieFrom(start));
    expect(bad.headers.location).toBe('/login?error=oauth_state');
    const back = await request(o.app).get(`/api/auth/oauth/google/callback?code=c&state=${state}`).set('Cookie', cookieFrom(start));
    expect(back.headers.location).toBe('/');
    const session = String(back.headers['set-cookie']).match(/vp_session=[^;]+/)![0];
    const me = (await visitor(o.app, session).get('/api/auth/me')).body.user;
    expect(me.email).toBe('gina@example.com');
    const again = await request(o.app).get('/api/auth/oauth/google/start');
    const repeat = await request(o.app).get(`/api/auth/oauth/google/callback?code=c&state=${new URL(again.headers.location!).searchParams.get('state')}`)
      .set('Cookie', cookieFrom(again));
    const second = String(repeat.headers['set-cookie']).match(/vp_session=[^;]+/)![0];
    expect((await visitor(o.app, second).get('/api/auth/me')).body.user.id).toBe(me.id);
    fake.mockRestore();
    await o.db.close();
  });
});

describe('the app', () => {
  it('answers health, charts and robots, with safe headers and JSON errors', async () => {
    const health = await request(t.app).get('/api/health');
    expect(health.body).toEqual({ ok: true });
    expect(health.headers['x-powered-by']).toBeUndefined();
    expect(health.headers['content-security-policy']).toContain("img-src 'self' data: blob:");
    expect((await request(t.app).get('/robots.txt')).text).toContain('Disallow: /');
    expect((await request(t.app).get('/api/charts')).body.charts).toHaveLength(21);
    const missing = await request(t.app).get('/api/nothing');
    expect(missing.body.error.code).toBe('not_found');
    const broken = await request(t.app).post('/api/auth/login').set('X-Requested-With', 'vizpilot').type('json').send('{');
    expect(broken.status).toBe(400);
    expect(broken.text).not.toContain('at ');
  });
});

describe('upload limits', () => {
  it('are told to the browser from the server settings', async () => {
    const small = await setup({ config: { maxRows: 7, maxColumns: 3, maxBytes: 2048 } });
    const res = await request(small.app).get('/api/auth/me');
    expect(res.body.limits).toEqual({ maxRows: 7, maxColumns: 3, maxBytes: 2048 });
    await small.db.close();
  });
});
