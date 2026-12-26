/** Deleting an account without a password takes a fresh sign-in with its provider. The provider here is a fake. */
import { createHash } from 'node:crypto';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Request } from 'express';
import { readCookie } from '../server/auth/sessions';
import { migrate } from '../server/db/migrate';
import { PASSWORD, setup, signUp, visitor } from './helpers';

/** Who the fake provider says came back. */
interface Answer {
  sub?: string;
  /** Seconds ago. Null: not said. */
  authAge?: number | null;
  claims?: Record<string, unknown>;
  idToken?: string;
  /** Runs while the provider is answering. */
  during?: () => Promise<unknown>;
}

let t: Awaited<ReturnType<typeof setup>>;
let answer: Answer;
let nonce: string;
let tokenRequests: URLSearchParams[];

beforeEach(async () => {
  t = await setup({ config: { google: { clientId: 'gid', clientSecret: 's' }, github: { clientId: 'hid', clientSecret: 's' } } });
  answer = {};
  tokenRequests = [];
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith('token')) {
      tokenRequests.push(new URLSearchParams(String(init!.body)));
      const now = Math.floor(Date.now() / 1000);
      const age = answer.authAge === undefined ? 5 : answer.authAge;
      const claims = {
        iss: 'https://accounts.google.com', aud: 'gid', exp: now + 3600, sub: answer.sub ?? 'ann-google', nonce,
        ...(age !== null && { auth_time: now - age }), ...answer.claims,
      };
      const idToken = answer.idToken ?? `x.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.y`;
      const { during } = answer;
      answer.during = undefined;
      await during?.();
      return Response.json({ access_token: 'at', id_token: idToken });
    }
    if (url.pathname === '/user') return Response.json({ id: answer.sub ?? 'ann-github' });
    throw new Error(`unexpected request to ${url}`);
  });
});
afterEach(async () => {
  vi.restoreAllMocks();
  await t.db.close();
});

type Person = Awaited<ReturnType<typeof person>>;

/** An account without a password, linked to both providers. */
async function person(name: string) {
  const user = await signUp(t.app, `${name}@example.com`);
  await t.db.query('UPDATE users SET password_hash = NULL WHERE id = $1', [user.id]);
  for (const provider of ['google', 'github']) {
    await t.db.query('INSERT INTO oauth_accounts (provider, provider_user_id, user_id) VALUES ($1,$2,$3)', [provider, `${name}-${provider}`, user.id]);
  }
  return { ...user, email: `${name}@example.com` };
}

/** Another sign-in to the same account. */
async function secondSession(user: Person) {
  const token = 'another-session';
  await t.db.query(`INSERT INTO sessions (id, user_id, expires_at) VALUES ($1,$2, now() + interval '1 day')`, [
    createHash('sha256').update(token).digest('hex'), user.id,
  ]);
  return { ...user, ...visitor(t.app, `vp_session=${token}`) };
}

/** The same person with a different `vp_recheck` cookie, or none: what someone holding only the session has. */
function withCheck<P extends { cookie: string }>(user: P, value: string | null) {
  const cookie = [user.cookie.split('; ')[0], value === null ? '' : `vp_recheck=${value}`].filter(Boolean).join('; ');
  return { ...user, cookie };
}

/** Leaves the new cookie in `user`, as a browser would. */
async function start(user: Person, provider = 'google') {
  const res = await visitor(t.app, user.cookie).post('/api/account/recheck', { provider });
  expect(res.status, res.text).toBe(200);
  const set = String(res.headers['set-cookie']);
  expect(set).toMatch(/^vp_recheck=[\w-]{43}; Max-Age=900; Path=\/; .*HttpOnly; SameSite=Lax$/);
  user.cookie = withCheck(user, set.match(/vp_recheck=([^;]+)/)![1]!).cookie;
  Object.assign(user, visitor(t.app, user.cookie));
  const url = new URL(res.body.url);
  nonce = url.searchParams.get('nonce') ?? '';
  return { url, state: url.searchParams.get('state')! };
}

/** The provider sending the browser back. */
const back = (user: { cookie: string }, state: string, provider = 'google', query = 'code=c') =>
  request(t.app).get(`/api/auth/oauth/${provider}/callback?${query}${state && `&state=${state}`}`).set('Cookie', user.cookie);

async function confirm(user: Person, provider = 'google') {
  const res = await back(user, (await start(user, provider)).state, provider);
  return res.headers.location;
}

const remove = (user: Person, email = user.email) =>
  request(t.app).delete('/api/account').set('X-Requested-With', 'vizpilot').set('Cookie', user.cookie).send({ email });

async function refused(user: Person) {
  const res = await remove(user);
  expect([res.status, res.body.error?.code]).toEqual([403, 'not_rechecked']);
  expect(await t.db.query('SELECT 1 FROM users WHERE id = $1', [user.id])).toHaveLength(1);
}

const count = async (table: string) => (await t.db.query(`SELECT 1 FROM ${table}`)).length;

describe('deleting an account without a password', () => {
  it('is refused without confirming with a provider, and after only starting to', async () => {
    const ann = await person('ann');
    await refused(ann);
    await start(ann);
    await refused(ann);
    expect((await ann.get('/api/account')).body.account).toMatchObject({ hasPassword: false, recheckWith: ['google', 'github'], confirmedSeconds: null });
  });

  it('works after confirming with Google, which is asked for the time of its own sign-in', async () => {
    const ann = await person('ann');
    const { url, state } = await start(ann);
    expect(url.origin).toBe('https://accounts.google.com');
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      prompt: 'select_account', scope: 'openid', redirect_uri: 'https://app.test/api/auth/oauth/google/callback', code_challenge_method: 'S256',
    });
    expect(JSON.parse(url.searchParams.get('claims')!)).toEqual({ id_token: { auth_time: { essential: true } } });
    const sessions = await count('sessions');
    const res = await back(ann, state);
    expect(res.headers.location).toBe('/account?recheck=ok');
    // Not a sign-in: only the check's own cookie, now for 5 minutes.
    expect(res.headers['set-cookie']).toHaveLength(1);
    expect(String(res.headers['set-cookie'])).toMatch(/^vp_recheck=.*Max-Age=600/);
    expect(await count('sessions')).toBe(sessions);
    expect(createHash('sha256').update(tokenRequests[0]!.get('code_verifier')!).digest('base64url')).toBe(url.searchParams.get('code_challenge'));
    const left = (await ann.get('/api/account')).body.account.confirmedSeconds;
    expect(left).toBeGreaterThan(4 * 60);
    expect(left).toBeLessThanOrEqual(5 * 60);
    // The typed address is still asked for, and a mistake there doesn't use the confirmation up.
    expect((await remove(ann, 'bo@example.com')).body.error.code).toBe('not_confirmed');
    const done = await remove(ann);
    expect(done.status).toBe(200);
    expect(String(done.headers['set-cookie'])).toMatch(/vp_recheck=;/);
    expect(await count('users')).toBe(0);
    expect(await count('deletion_checks')).toBe(0);
    expect((await remove(ann)).status).toBe(401);
  });

  it('works after confirming with GitHub', async () => {
    const ann = await person('ann');
    const { url, state } = await start(ann, 'github');
    expect(url.origin).toBe('https://github.com');
    expect(url.searchParams.get('prompt')).toBe('select_account');
    expect((await back(ann, state, 'github')).headers.location).toBe('/account?recheck=ok');
    expect((await remove(ann)).status).toBe(200);
  });

  it('runs out after 5 minutes', async () => {
    const ann = await person('ann');
    expect(await confirm(ann)).toBe('/account?recheck=ok');
    await t.db.query(`UPDATE deletion_checks SET expires_at = now() - interval '1 second'`);
    expect((await ann.get('/api/account')).body.account.confirmedSeconds).toBeNull();
    await refused(ann);
  });

  it('gives 10 minutes to come back from the provider', async () => {
    const ann = await person('ann');
    const { state } = await start(ann);
    await t.db.query(`UPDATE deletion_checks SET expires_at = now() - interval '1 second'`);
    expect((await back(ann, state)).headers.location).toBe('/account?recheck=expired');
    await refused(ann);
  });

  it('names the cookie __Host- in production, and takes only the name that belongs', async () => {
    const live = await setup({ config: { production: true, google: { clientId: 'gid', clientSecret: 's' } } });
    const local = t;
    t = live;
    try {
      const ann = await person('ann');
      const res = await ann.post('/api/account/recheck', { provider: 'google' });
      const set = String(res.headers['set-cookie']);
      expect(set).toMatch(/^__Host-vp_recheck=[\w-]{43}; Max-Age=900; Path=\/; .*HttpOnly; Secure; SameSite=Lax$/);
      expect(set).not.toContain('Domain');
      const value = set.match(/=([^;]+)/)![1];
      const url = new URL(res.body.url);
      nonce = url.searchParams.get('nonce')!;
      const state = url.searchParams.get('state')!;
      const held = (name: string) => ({ cookie: `${ann.cookie}; ${name}=${value}` });
      expect((await back(held('__Host-vp_recheck'), state)).headers.location).toBe('/account?recheck=ok');
      await refused({ ...ann, ...held('vp_recheck') });
      const done = await remove({ ...ann, ...held('__Host-vp_recheck') });
      expect(done.status).toBe(200);
      expect(String(done.headers['set-cookie'])).toMatch(/__Host-vp_recheck=; Path=\/; Expires=.*1970.*Secure/);
    } finally {
      t = local;
      await live.db.close();
    }
    // And the other way round.
    const bo = await person('bo');
    answer.sub = 'bo-google';
    expect(await confirm(bo)).toBe('/account?recheck=ok');
    await refused({ ...bo, cookie: bo.cookie.replace('vp_recheck=', '__Host-vp_recheck=') });
  });

  it('does not read a look-alike cookie as the real one', async () => {
    // Browsers protect `__Host-` by the first characters of the name, so another subdomain can set these.
    const read = (cookie: string) => readCookie({ headers: { cookie } } as Request, '__Host-vp_recheck');
    for (const space of ['\u00a0', '\u000b', '\u000c']) {
      expect(read(`${space}__Host-vp_recheck=planted`)).toBeNull();
      expect(read(`__Host-vp_recheck${space}=planted`)).toBeNull();
      expect(read(`${space}__Host-vp_recheck=planted; __Host-vp_recheck=real`)).toBe('real');
      expect(read(`__Host-vp_recheck=real${space}`)).toBe(`real${space}`);
    }
    expect(read('a=1;  \t__Host-vp_recheck \t= real\t ; b=2')).toBe('real');
    // And over HTTP, where the byte arrives as itself.
    const ann = await person('ann');
    expect(await confirm(ann)).toBe('/account?recheck=ok');
    await refused({ ...ann, cookie: ann.cookie.replace('vp_recheck=', '\u00a0vp_recheck=') });
    expect((await remove(ann)).status).toBe(200);
  });

  it('takes each state once', async () => {
    const ann = await person('ann');
    const { state } = await start(ann);
    await back(ann, state).expect(302);
    await t.db.query(`UPDATE deletion_checks SET expires_at = now() + interval '1 second'`);
    expect((await back(ann, state)).headers.location).toBe('/account?recheck=failed');
    // A replay renews nothing.
    expect(await t.db.query(`SELECT 1 FROM deletion_checks WHERE expires_at > now() + interval '1 minute'`)).toHaveLength(0);
    expect(tokenRequests).toHaveLength(1);
  });

  it('uses a confirmation once, even when the deletion is sent twice together', async () => {
    const ann = await person('ann');
    await confirm(ann);
    const statuses = (await Promise.all([remove(ann), remove(ann)])).map((r) => r.status);
    expect(statuses.filter((s) => s === 200)).toHaveLength(1);
  });

  it('belongs to the session that asked', async () => {
    const ann = await person('ann');
    const other = await secondSession(ann);
    const { state } = await start(ann);
    expect((await back(other, state)).headers.location).toBe('/account?recheck=failed');
    await refused(other);
    // Still good for the one that asked, and only for it.
    expect((await back(ann, state)).headers.location).toBe('/account?recheck=ok');
    await refused(other);
    expect((await remove(ann)).status).toBe(200);
  });

  it('belongs to the account that asked', async () => {
    const [ann, bo] = [await person('ann'), await person('bo')];
    const { state } = await start(ann);
    answer.sub = 'bo-google';
    expect((await back(bo, state)).headers.location).toBe('/account?recheck=failed');
    await refused(bo);
    answer = {};
    await back(ann, state).expect(302);
    await refused(bo);
    // Even if the row's session were someone else's.
    await t.db.query('UPDATE deletion_checks SET user_id = $1', [bo.id]);
    await refused(ann);
  });

  it('needs a provider account already linked to this one, and signs nobody in or up', async () => {
    const ann = await person('ann');
    await person('bo');
    const before = [await count('users'), await count('sessions'), await count('oauth_accounts')];
    for (const sub of ['bo-google', 'nobody']) {
      answer = { sub, claims: { email: 'new@example.com', email_verified: true } };
      const { state } = await start(ann);
      const res = await back(ann, state);
      expect(res.headers.location).toBe('/account?recheck=wrong_account');
      expect(String(res.headers['set-cookie'])).toMatch(/^vp_recheck=;/);
      await refused(ann);
    }
    // Linked, but to the other provider.
    answer = { sub: 'ann-google' };
    expect(await confirm(ann, 'github')).toBe('/account?recheck=wrong_account');
    expect([await count('users'), await count('sessions'), await count('oauth_accounts')]).toEqual(before);
  });

  it('refuses a missing or forged state', async () => {
    const ann = await person('ann');
    await start(ann);
    expect((await back(ann, 'delete.forged')).headers.location).toBe('/account?recheck=failed');
    // Without the mark it is a sign-in, which this browser didn't start.
    for (const state of ['', 'forged']) expect((await back(ann, state)).headers.location).toBe('/login?error=oauth_state');
    expect((await back({ cookie: '' }, 'delete.forged')).headers.location).toBe('/account?recheck=failed');
    expect(tokenRequests).toHaveLength(0);
    await refused(ann);
  });

  it('does not take a confirmation’s state for a sign-in, or the other provider’s callback', async () => {
    const ann = await person('ann');
    const { state } = await start(ann);
    expect((await back(ann, state, 'github')).headers.location).toBe('/account?recheck=failed');
    expect((await back({ cookie: `vp_oauth=google.${state}` }, state)).headers.location).toBe('/account?recheck=failed');
    expect(tokenRequests).toHaveLength(0);
  });

  it('says when it was cancelled', async () => {
    const ann = await person('ann');
    const { state } = await start(ann);
    expect((await back(ann, state, 'google', 'error=access_denied')).headers.location).toBe('/account?recheck=cancelled');
    await refused(ann);
  });

  it('refuses a Google sign-in that is old, or whose time it doesn’t say', async () => {
    const ann = await person('ann');
    for (const [authAge, result] of [[6 * 60, 'stale'], [-10 * 60, 'stale'], [null, 'unavailable']] as const) {
      answer = { authAge };
      expect(await confirm(ann)).toBe(`/account?recheck=${result}`);
      await refused(ann);
    }
  });

  it('refuses an ID token that is not this check’s', async () => {
    const ann = await person('ann');
    for (const claims of [{ aud: 'another-app' }, { iss: 'https://evil.test' }, { exp: 1 }, { nonce: 'another' }]) {
      answer = { claims };
      expect(await confirm(ann)).toBe('/account?recheck=failed');
    }
    await refused(ann);
  });

  it('forgets the last confirmation when another is started, and when the session ends', async () => {
    const ann = await person('ann');
    await confirm(ann);
    await start(ann);
    await refused(ann);
    await confirm(ann);
    await ann.post('/api/auth/logout');
    expect(await count('deletion_checks')).toBe(0);
  });

  it('is only offered for linked providers that are on, and not to accounts with a password', async () => {
    const cy = await signUp(t.app, 'cy@example.com');
    expect((await cy.post('/api/account/recheck', { provider: 'google' })).body.error.code).toBe('has_password');
    expect((await cy.get('/api/account')).body.account).toMatchObject({ hasPassword: true, recheckWith: [], confirmedSeconds: null });
    const ann = await person('ann');
    await t.db.query(`DELETE FROM oauth_accounts WHERE user_id = $1 AND provider = 'github'`, [ann.id]);
    expect((await ann.post('/api/account/recheck', { provider: 'github' })).body.error.code).toBe('no_recheck');
    expect((await visitor(t.app).post('/api/account/recheck', { provider: 'google' })).status).toBe(401);
    // Not from another site.
    expect((await request(t.app).post('/api/account/recheck').set('Cookie', ann.cookie).send({ provider: 'google' })).status).toBe(403);
  });

  it.each(['google', 'github'])('does not let a copied session use what the person confirms with %s', async (provider) => {
    const ann = await person('ann');
    // Someone with a copy of her session cookie starts a check, and sends her the address.
    const thief = { ...ann };
    const { state } = await start(thief, provider);
    // She completes it in her own browser, signed in to the same session, but without the check's cookie.
    const res = await back(ann, state, provider);
    expect(res.headers.location).toBe('/account?recheck=failed');
    expect(res.headers['set-cookie']).toBeUndefined();
    await refused(thief);
    await refused(ann);
    // And it is used up.
    expect((await back(thief, state, provider)).headers.location).toBe('/account?recheck=failed');
    await refused(thief);
    expect(tokenRequests).toHaveLength(0);
  });

  it.each([null, 'wrong'])('needs the browser that started it at the callback: cookie %s', async (value) => {
    const ann = await person('ann');
    const { state } = await start(ann);
    expect((await back(withCheck(ann, value), state)).headers.location).toBe('/account?recheck=failed');
    await refused(ann);
    expect(tokenRequests).toHaveLength(0);
  });

  it.each([null, 'wrong'])('needs the browser that started it to delete: cookie %s', async (value) => {
    const ann = await person('ann');
    expect(await confirm(ann)).toBe('/account?recheck=ok');
    const copy = withCheck(ann, value);
    await refused(copy);
    expect((await visitor(t.app, copy.cookie).get('/api/account')).body.account.confirmedSeconds).toBeNull();
    // Still good where it was made.
    expect((await remove(ann)).status).toBe(200);
  });

  it('does not confirm a check started while the last one was being answered', async () => {
    const ann = await person('ann');
    const { state } = await start(ann);
    const waiting = { ...ann };
    answer.during = () => start(waiting);
    expect((await back(ann, state)).headers.location).toBe('/account?recheck=failed');
    expect(await t.db.query('SELECT 1 FROM deletion_checks WHERE confirmed_at IS NOT NULL')).toHaveLength(0);
    await refused(waiting);
  });

  it('writes to the audit log only for a check that was waiting, and limits the callback', async () => {
    const ann = await person('ann');
    const logged = async () => (await t.db.query(`SELECT action FROM audit_log WHERE action LIKE 'recheck%'`)).map((r) => r.action);
    for (let i = 0; i < 30; i++) await back(ann, 'delete.x').expect(302);
    expect(await logged()).toEqual([]);
    // The page, not JSON, and always the same address whatever was asked for.
    const over = await back(ann, 'delete.x', 'google', 'code=c&next=https://evil.test&redirect_uri=https://evil.test');
    expect([over.status, over.headers.location]).toEqual([302, '/account?recheck=too_many']);
    expect((await back(ann, 'delete.x', 'github')).headers.location).toBe('/account?recheck=too_many');
    // Sign-in's callback is not counted with them.
    await back(ann, 'x').expect(302);
    await t.db.query('DELETE FROM rate_limits');
    await confirm(ann);
    expect(await logged()).toEqual(['recheck_confirmed']);
  });

  it('does not quote an ID token it can’t read in the log', async () => {
    const ann = await person('ann');
    answer = { idToken: `x.${Buffer.from('{"sub":secret-sub}').toString('base64url')}.y` };
    expect(await confirm(ann)).toBe('/account?recheck=failed');
    expect(vi.mocked(console.warn).mock.calls).toEqual([['Confirming with google failed: the ID token could not be read']]);
  });

  it('tries the migration again after a deadlock, and not after anything else', async () => {
    const transaction = vi.spyOn(t.db, 'transaction');
    transaction.mockRejectedValueOnce(Object.assign(new Error('deadlock detected'), { code: '40P01' }));
    await migrate(t.db);
    expect(transaction).toHaveBeenCalledTimes(2);
    transaction.mockRejectedValue(Object.assign(new Error('deadlock detected'), { code: '40P01' }));
    await expect(migrate(t.db, 2)).rejects.toThrow('deadlock');
    expect(transaction).toHaveBeenCalledTimes(4);
    transaction.mockRejectedValue(new Error('something else'));
    await expect(migrate(t.db)).rejects.toThrow('something else');
    expect(transaction).toHaveBeenCalledTimes(5);
  });

  it('leaves an account with a password as it was', async () => {
    const cy = await signUp(t.app, 'cy@example.com');
    const res = await request(t.app).delete('/api/account').set('X-Requested-With', 'vizpilot').set('Cookie', cy.cookie)
      .send({ email: 'cy@example.com', password: PASSWORD });
    expect(res.status).toBe(200);
  });
});
