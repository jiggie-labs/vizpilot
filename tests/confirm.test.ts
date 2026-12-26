import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { inbox } from '../server/auth/confirm';
import { unconfirmedCommand } from '../server/auth/unconfirmed';
import { createApp } from '../server/app';
import type { Config } from '../server/config';
import { cookieFrom, newViz, PASSWORD, setup, signUp, visitor, type App } from './helpers';

const EMAIL = { apiKey: 'test-key', from: 'VizPilot <no-reply@app.test>' };
const GOOGLE = { clientId: 'id', clientSecret: 'secret' };

interface Mail { to: string; subject: string; text: string }
let mails: Mail[];
let refuse: boolean;
/** What Google says when asked who signed in. */
let google: { sub: string; email: string; email_verified: boolean };
const open: { close: () => Promise<void> }[] = [];

beforeEach(() => {
  mails = [];
  refuse = false;
  // Stands in for the mail service and for Google. Nothing leaves this computer.
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
    const to = String(url);
    if (to === 'https://api.resend.com/emails') {
      if (refuse) return new Response('no', { status: 500 });
      const body = JSON.parse(String(init!.body));
      mails.push({ to: body.to[0], subject: body.subject, text: body.text });
      return Response.json({ id: 'x' });
    }
    if (to.includes('token')) return Response.json({ access_token: 'at' });
    if (to.includes('userinfo')) return Response.json({ ...google, name: 'G' });
    throw new Error(`an unexpected request to ${to}`);
  });
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(async () => {
  vi.restoreAllMocks();
  while (open.length) await open.pop()!.close();
});

async function start(config: Partial<Config> = { email: EMAIL }) {
  const t = await setup({ config });
  open.push(t.db);
  return t;
}

const tokenIn = (mail: Mail) => new URL(mail.text.match(/https:\/\/\S+/)![0]).hash.replace('#token=', '');
const lastToken = () => tokenIn(mails.at(-1)!);
/** Signed out, with the password every account here is made with. */
const confirm = (app: App, token: string, password: string | undefined = PASSWORD) => visitor(app).post('/api/auth/confirm', { token, password });
const resetToken = async (app: App, email: string) => {
  const before = mails.length;
  await visitor(app).post('/api/auth/forgot', { email });
  expect(mails.length).toBe(before + 1);
  return lastToken();
};
const reset = (app: App, token: string, password = 'the-owners-password') => visitor(app).post('/api/auth/reset', { token, password });

/** Runs `action` once, just after the request under way has read what `sql` asks for: a race, made to happen. */
function meanwhile(db: Awaited<ReturnType<typeof setup>>['db'], sql: string, action: () => Promise<unknown>) {
  const query = db.query.bind(db);
  let done = false;
  vi.spyOn(db, 'query').mockImplementation(async (text: string, params?: unknown[]) => {
    const rows = await query(text, params);
    if (!done && text.startsWith(sql)) {
      done = true;
      await action();
    }
    return rows as never;
  });
}
const me = async (app: App, cookie: string) => (await visitor(app, cookie).get('/api/auth/me')).body.user;

async function googleSignIn(app: App) {
  const begin = await request(app).get('/api/auth/oauth/google/start');
  const state = new URL(begin.headers.location!).searchParams.get('state');
  const back = await request(app).get(`/api/auth/oauth/google/callback?code=c&state=${state}`).set('Cookie', cookieFrom(begin));
  return { to: back.headers.location, session: String(back.headers['set-cookie']).match(/vp_session=[^;]+/)?.[0] ?? '' };
}

describe('while email is not set up', () => {
  it('nothing is asked, sent or refused', async () => {
    const t = await start({ email: null });
    const ann = await signUp(t.app, 'ann@example.com');
    expect(await me(t.app, ann.cookie)).toEqual({ id: ann.id, email: 'ann@example.com', name: 'Test' });
    const viz = await newViz(ann);
    const published = await ann.post(`/api/visualizations/${viz.id}/publish`, { rev: viz.rev });
    expect(published.status).toBe(200);
    expect((await ann.post('/api/auth/confirm/send')).status).toBe(404);
    expect((await ann.get('/api/account/export')).body.account).not.toHaveProperty('emailConfirmedAt');
    expect((await ann.get('/api/account')).body.account).not.toHaveProperty('unconfirmed');
    const login = await visitor(t.app).post('/api/auth/login', { email: 'ann@example.com', password: PASSWORD });
    expect(login.body.user).not.toHaveProperty('unconfirmed');
    expect(mails).toEqual([]);
    expect(await t.db.query('SELECT * FROM email_confirmations')).toEqual([]);
  });
});

describe('switching email on', () => {
  it('counts accounts from before as unconfirmed, leaving what they published up', async () => {
    const before = await start({ email: null });
    const old = await signUp(before.app, 'old@example.com');
    let viz = await newViz(old);
    viz = (await old.post(`/api/visualizations/${viz.id}/publish`, { rev: viz.rev })).body.visualization;
    const slug = viz.publication.slug;

    const app = createApp({ db: before.db, config: { ...before.config, email: EMAIL } });
    const now = visitor(app, old.cookie);
    expect((await me(app, old.cookie)).unconfirmed).toBe(true);
    expect((await visitor(app).get(`/api/public/${slug}`)).status).toBe(200);
    expect(mails).toEqual([]);

    // A changed chart: the change is kept, but the public copy stays as it was.
    viz = (await now.patch(`/api/visualizations/${viz.id}`, { name: 'A new name' })).body.visualization;
    const update = await now.post(`/api/visualizations/${viz.id}/publish`, { rev: viz.rev });
    expect(update.status).toBe(403);
    expect(update.body.error.code).toBe('unconfirmed');
    expect((await visitor(app).get(`/api/public/${slug}`)).body.chart.name).not.toBe('A new name');

    const gone = await now.delete(`/api/visualizations/${viz.id}/publish`);
    expect(gone.status).toBe(200);
    expect((await now.post(`/api/visualizations/${viz.id}/publish`, { rev: gone.body.visualization.rev })).status).toBe(403);

    expect((await now.post('/api/auth/confirm/send')).body).toEqual({ ok: true });
    expect((await confirm(app, lastToken())).status).toBe(200);
    expect((await me(app, old.cookie))).not.toHaveProperty('unconfirmed');
    expect((await now.post(`/api/visualizations/${viz.id}/publish`, { rev: gone.body.visualization.rev })).status).toBe(200);
  });
});

describe('confirming', () => {
  it('lets a new account work at once, and needs only the publishing to wait', async () => {
    const t = await start();
    const res = await visitor(t.app).post('/api/auth/signup', { email: 'new@example.com', password: PASSWORD, name: '<a href=x>Buy now</a>' });
    expect(res.body.user.unconfirmed).toBe(true);
    const user = visitor(t.app, cookieFrom(res));
    expect(mails).toHaveLength(1);
    expect(mails[0]!.to).toBe('new@example.com');
    expect(mails[0]!.text).not.toContain('Buy now');
    expect(mails[0]!.text).toContain('https://app.test/confirm#token=');
    const [row] = await t.db.query('SELECT * FROM email_confirmations');
    expect(row!.token_hash).not.toBe(lastToken());
    expect(row!.email).toBe('new@example.com');
    const hours = (new Date(row!.expires_at).getTime() - Date.now()) / 3_600_000;
    expect(hours).toBeGreaterThan(23.9);
    expect(hours).toBeLessThanOrEqual(24);

    const upload = await user.upload('a.csv', 'a,b\nx,1\ny,2\n');
    expect(upload.status).toBe(200);
    const viz = (await user.post('/api/visualizations', { datasetId: upload.body.dataset.id })).body.visualization;
    expect((await user.post(`/api/visualizations/${viz.id}/publish`, { rev: viz.rev })).status).toBe(403);
    expect(await t.db.query('SELECT * FROM publications')).toEqual([]);

    // Signed out, in another browser: it confirms, and signs nobody in. Then the link is dead.
    const done = await confirm(t.app, lastToken());
    expect(done.body).toEqual({ ok: true });
    expect(done.headers['set-cookie']).toBeUndefined();
    expect((await confirm(t.app, lastToken())).body.error.code).toBe('bad_token');
    expect((await user.post(`/api/visualizations/${viz.id}/publish`, { rev: viz.rev })).status).toBe(200);
    expect((await user.get('/api/account/export')).body.account.emailConfirmedAt).toBeTruthy();
    // Nothing more is sent to a confirmed address.
    expect((await user.post('/api/auth/confirm/send')).status).toBe(200);
    expect(mails).toHaveLength(1);
  });

  it('refuses to publish before the chart is drawn', async () => {
    const t = await start();
    const user = await signUp(t.app, 'a@example.com');
    const viz = await newViz(user);
    const query = vi.spyOn(t.db, 'query');
    expect((await user.post(`/api/visualizations/${viz.id}/publish`, { rev: viz.rev })).status).toBe(403);
    // Drawing starts by reading the step.
    expect(query.mock.calls.map((c) => String(c[0])).filter((sql) => sql.startsWith('SELECT state FROM steps'))).toEqual([]);
  });

  it('does nothing for a link that is only opened', async () => {
    const t = await start();
    const user = await signUp(t.app, 'a@example.com');
    expect((await request(t.app).get(`/api/auth/confirm?token=${lastToken()}`)).status).toBe(404);
    expect((await me(t.app, user.cookie)).unconfirmed).toBe(true);
    // Nor for a request another site could make.
    expect((await request(t.app).post('/api/auth/confirm').send({ token: lastToken() })).status).toBe(403);
    expect((await me(t.app, user.cookie)).unconfirmed).toBe(true);
  });

  it('refuses a link that has run out, or is for another address or account', async () => {
    const t = await start();
    const user = await signUp(t.app, 'a@example.com');
    const token = lastToken();
    expect((await confirm(t.app, 'no-such-token')).status).toBe(400);
    await t.db.query(`UPDATE email_confirmations SET expires_at = now() - interval '1 minute'`);
    expect((await confirm(t.app, token)).status).toBe(400);
    await t.db.query(`UPDATE email_confirmations SET expires_at = now() + interval '1 hour'`);
    await t.db.query(`UPDATE users SET email = 'b@example.com'`);
    expect((await confirm(t.app, token)).status).toBe(400);
    expect((await me(t.app, user.cookie)).unconfirmed).toBe(true);
  });

  it('keeps an earlier link good after sending another, until one is used', async () => {
    const t = await start();
    const user = await signUp(t.app, 'a@example.com');
    const first = lastToken();
    await user.post('/api/auth/confirm/send');
    const second = lastToken();
    expect((await confirm(t.app, first)).status).toBe(200);
    expect((await confirm(t.app, second)).status).toBe(400);
  });

  it('keeps the account when the mail service refuses, and says so on a resend', async () => {
    const t = await start();
    refuse = true;
    const user = await signUp(t.app, 'a@example.com');
    const res = await user.post('/api/auth/confirm/send');
    expect(res.status).toBe(502);
    expect(res.body.error.code).toBe('not_sent');
  });
});

describe('how much can be sent', () => {
  const from = (app: App, ip: string, url: string, body: object, cookie = '') =>
    request(app).post(url).set('X-Requested-With', 'vizpilot').set('X-Forwarded-For', ip).set('Cookie', cookie).send(body);
  const signUpFrom = async (app: App, ip: string, email: string) =>
    cookieFrom(await from(app, ip, '/api/auth/signup', { email, password: PASSWORD, name: 'T' }));
  const resend = (app: App, ip: string, cookie: string) => from(app, ip, '/api/auth/confirm/send', {}, cookie);

  it('is limited for one account', async () => {
    const t = await start();
    const cookie = await signUpFrom(t.app, '10.0.0.1', 'a@example.com');
    expect((await resend(t.app, '10.0.0.2', cookie)).status).toBe(200);
    expect((await resend(t.app, '10.0.0.3', cookie)).status).toBe(200);
    expect((await resend(t.app, '10.0.0.4', cookie)).status).toBe(429);
    expect(mails).toHaveLength(3);
  });

  it('is limited for one address, also over deleting the account and signing up again', async () => {
    const t = await start();
    for (let i = 0; i < 4; i++) {
      const cookie = await signUpFrom(t.app, `10.0.1.${i}`, 'victim@example.com');
      await resend(t.app, `10.0.2.${i}`, cookie);
      await t.db.query(`DELETE FROM users WHERE email = 'victim@example.com'`);
    }
    expect(mails).toHaveLength(3);
  });

  it('is limited for one network, without using up anyone’s own share', async () => {
    const t = await start();
    for (let i = 0; i < 12; i++) await signUpFrom(t.app, '10.0.3.1', `p${i}@example.com`);
    expect(mails).toHaveLength(10);
    const cookie = await signUpFrom(t.app, '10.0.3.1', 'late@example.com');
    for (const n of [1, 2, 3]) expect((await resend(t.app, `10.0.4.${n}`, cookie)).status).toBe(200);
  });

  it('is limited for reset links to one address, without saying so, and the last link stays good', async () => {
    const t = await start();
    await signUp(t.app, 'a@example.com');
    mails = [];
    for (let i = 0; i < 5; i++) expect((await from(t.app, `10.0.5.${i}`, '/api/auth/forgot', { email: 'a@example.com' })).body).toEqual({ ok: true });
    expect(mails).toHaveLength(3);
    const reset = await visitor(t.app).post('/api/auth/reset', { token: lastToken(), password: 'a-brand-new-password' });
    expect(reset.status).toBe(200);
  });
});

describe('an address someone else signed up with', () => {
  it('goes to its owner with a password reset, which confirms it and ends the other’s way in', async () => {
    const t = await start();
    const squatter = await signUp(t.app, 'owner@example.com');
    const theirs = lastToken();
    await visitor(t.app).post('/api/auth/forgot', { email: 'owner@example.com' });
    const res = await visitor(t.app).post('/api/auth/reset', { token: lastToken(), password: 'the-owners-password' });
    expect(res.status).toBe(200);
    expect(await me(t.app, squatter.cookie)).toBeNull();
    expect((await visitor(t.app).post('/api/auth/login', { email: 'owner@example.com', password: PASSWORD })).status).toBe(401);
    const owner = await visitor(t.app).post('/api/auth/login', { email: 'owner@example.com', password: 'the-owners-password' });
    expect(owner.body.user).not.toHaveProperty('unconfirmed');
    expect((await confirm(t.app, theirs)).status).toBe(400);
    expect(await t.db.query('SELECT * FROM email_confirmations')).toEqual([]);
  });

  it('is never joined by a Google sign-in, confirmed or not', async () => {
    const t = await start({ email: EMAIL, google: GOOGLE });
    await signUp(t.app, 'owner@example.com');
    google = { sub: '1', email: 'owner@example.com', email_verified: true };
    expect((await googleSignIn(t.app)).to).toBe('/login?error=oauth_use_password');
    await confirm(t.app, lastToken());
    expect((await googleSignIn(t.app)).to).toBe('/login?error=oauth_use_password');
    expect(await t.db.query('SELECT * FROM oauth_accounts')).toEqual([]);
  });
});

describe('signing in with Google', () => {
  it('makes a confirmed account, and confirms one from before at its next sign-in', async () => {
    const t = await start({ email: EMAIL, google: GOOGLE });
    google = { sub: '1', email: 'g@example.com', email_verified: true };
    const first = await googleSignIn(t.app);
    expect(await me(t.app, first.session)).not.toHaveProperty('unconfirmed');
    await t.db.query('UPDATE users SET email_verified_at = NULL');
    expect((await me(t.app, first.session)).unconfirmed).toBe(true);

    // Not by another address at the provider, nor by one it hasn't verified.
    google = { sub: '1', email: 'other@example.com', email_verified: true };
    expect((await me(t.app, (await googleSignIn(t.app)).session)).unconfirmed).toBe(true);
    google = { sub: '1', email: 'g@example.com', email_verified: false };
    expect((await me(t.app, (await googleSignIn(t.app)).session)).unconfirmed).toBe(true);
    google = { sub: '1', email: 'g@example.com', email_verified: true };
    expect(await me(t.app, (await googleSignIn(t.app)).session)).not.toHaveProperty('unconfirmed');
    expect(mails).toEqual([]);
  });
});

describe('confirming takes more than the inbox', () => {
  it('is one press when signed in to the account, and needs its password otherwise', async () => {
    const t = await start();
    const squatter = await signUp(t.app, 'owner@example.com');
    const token = lastToken();
    const other = await signUp(t.app, 'other@example.com');
    for (const cookie of ['', other.cookie]) {
      const asked = await visitor(t.app, cookie).post('/api/auth/confirm', { token });
      expect(asked.status).toBe(403);
      expect(asked.body.error.code).toBe('password_needed');
    }
    const wrong = await confirm(t.app, token, 'not-their-password');
    expect(wrong.body.error.code).toBe('wrong_password');
    expect((await me(t.app, squatter.cookie)).unconfirmed).toBe(true);
    expect((await confirm(t.app, 'no-such-token')).body.error.code).toBe('bad_token');
    // Signed in to it: the link is all it takes.
    const done = await squatter.post('/api/auth/confirm', { token });
    expect(done.status).toBe(200);
    expect(done.headers['set-cookie']).toBeUndefined();
  });

  it('counts password attempts with those at sign-in', async () => {
    const t = await start({ email: EMAIL, loginLimits: { perAddress: 100, perLogin: 3, windowMs: 60_000 } });
    await signUp(t.app, 'a@example.com');
    const token = lastToken();
    expect((await visitor(t.app).post('/api/auth/login', { email: 'a@example.com', password: 'guess-number-1' })).status).toBe(401);
    expect((await confirm(t.app, token, 'guess-number-2')).status).toBe(403);
    expect((await confirm(t.app, token, 'guess-number-3')).status).toBe(403);
    expect((await confirm(t.app, token, PASSWORD)).status).toBe(429);
    expect((await visitor(t.app).post('/api/auth/login', { email: 'a@example.com', password: PASSWORD })).status).toBe(429);
  });
});

describe('a password reset while something else is under way', () => {
  const HASH_READ = 'SELECT id, email, name, password_hash FROM users WHERE email';

  it('is not followed by a session for the old password', async () => {
    const t = await start();
    await signUp(t.app, 'owner@example.com');
    const token = await resetToken(t.app, 'owner@example.com');
    meanwhile(t.db, HASH_READ, async () => expect((await reset(t.app, token)).status).toBe(200));
    const login = await visitor(t.app).post('/api/auth/login', { email: 'owner@example.com', password: PASSWORD });
    expect(login.status).toBe(401);
    expect(login.headers['set-cookie']).toBeUndefined();
    expect(await t.db.query('SELECT * FROM sessions')).toEqual([]);
  });

  it('stops a publication asked for with a session it ended', async () => {
    const t = await start();
    const squatter = await signUp(t.app, 'owner@example.com');
    const viz = await newViz(squatter);
    const token = await resetToken(t.app, 'owner@example.com');
    // After the session was found good, and before anything is published. The reset also confirms the address.
    meanwhile(t.db, 'SELECT u.id, u.email, u.name FROM sessions', async () => expect((await reset(t.app, token)).status).toBe(200));
    expect((await squatter.post(`/api/visualizations/${viz.id}/publish`, { rev: viz.rev })).status).toBe(401);
    expect(await t.db.query('SELECT * FROM publications')).toEqual([]);
  });

  it('stops a deletion confirmed with the old password', async () => {
    const t = await start();
    const squatter = await signUp(t.app, 'owner@example.com');
    const token = await resetToken(t.app, 'owner@example.com');
    meanwhile(t.db, 'SELECT email, password_hash FROM users WHERE id', async () => expect((await reset(t.app, token)).status).toBe(200));
    const res = await squatter.delete('/api/account').send({ email: 'owner@example.com', password: PASSWORD });
    expect(res.status).toBe(403);
    expect(await t.db.query('SELECT 1 FROM users')).toHaveLength(1);
  });

  it('ends the account’s other reset links', async () => {
    const t = await start();
    await signUp(t.app, 'a@example.com');
    const first = await resetToken(t.app, 'a@example.com');
    refuse = true;
    await visitor(t.app).post('/api/auth/forgot', { email: 'a@example.com' });
    refuse = false;
    expect((await reset(t.app, first)).status).toBe(200);
    expect(await t.db.query('SELECT 1 FROM password_resets WHERE used_at IS NULL')).toEqual([]);
  });
});

describe('the mail quota', () => {
  const resend = (app: App, ip: string, cookie: string) =>
    request(app).post('/api/auth/confirm/send').set('X-Requested-With', 'vizpilot').set('X-Forwarded-For', ip).set('Cookie', cookie).send({});
  const signUpFrom = (app: App, ip: string, email: string) =>
    request(app).post('/api/auth/signup').set('X-Requested-With', 'vizpilot').set('X-Forwarded-For', ip).send({ email, password: PASSWORD, name: 'T' });

  const older = (db: Awaited<ReturnType<typeof setup>>['db'], email: string) =>
    db.query(`UPDATE users SET created_at = now() - interval '2 days' WHERE email = $1`, [email]);
  const forgot = (app: App, ip: string, email: string) =>
    request(app).post('/api/auth/forgot').set('X-Requested-With', 'vizpilot').set('X-Forwarded-For', ip).send({ email });
  const to = (address: string) => mails.filter((m) => m.to === address);
  const soon = () => new Promise((resolve) => setTimeout(resolve, 100));

  it('knows the ways of writing one inbox', () => {
    expect(inbox('a.b+news@gmail.com')).toBe('ab@gmail.com');
    expect(inbox('a.b@googlemail.com')).toBe('ab@gmail.com');
    expect(inbox('a.b+1@example.com')).toBe('a.b@example.com');
    expect(inbox('+x@example.com')).toBe('+x@example.com');
  });

  it('lets another spelling use up neither an owner’s resets nor their confirmations', async () => {
    const t = await start();
    // The stranger has an account under another spelling, and asks for all it can get.
    const stranger = cookieFrom(await signUpFrom(t.app, '10.1.1.1', 'janedoe+x@gmail.com'));
    for (const n of [2, 3, 4]) await resend(t.app, `10.1.1.${n}`, stranger);
    for (const n of [5, 6, 7, 8]) await forgot(t.app, `10.1.1.${n}`, 'janedoe+x@gmail.com');
    for (let i = 0; i < 6; i++) await signUpFrom(t.app, `10.1.2.${i}`, `janedoe+${i}@gmail.com`);
    mails = [];
    const owner = cookieFrom(await signUpFrom(t.app, '10.1.3.1', 'jane.doe@gmail.com'));
    expect((await resend(t.app, '10.1.3.1', owner)).status).toBe(200);
    for (const n of [1, 2]) await forgot(t.app, `10.1.3.${n}`, 'jane.doe@gmail.com');
    expect(to('jane.doe@gmail.com').map((m) => m.subject.split(' ')[0])).toEqual(['Confirm', 'Confirm', 'Reset', 'Reset']);
    // The inbox's own limit still holds back the third.
    expect((await resend(t.app, '10.1.3.3', owner)).status).toBe(429);
    await forgot(t.app, '10.1.3.3', 'jane.doe@gmail.com');
    expect(to('jane.doe@gmail.com')).toHaveLength(4);
  });

  it('gives a third an hour to an address whose inbox has had no more', async () => {
    const t = await start();
    await signUpFrom(t.app, '10.1.4.1', 'a@example.com');
    mails = [];
    for (let i = 0; i < 5; i++) await forgot(t.app, `10.1.5.${i}`, 'a@example.com');
    expect(mails).toHaveLength(3);
  });

  it('limits one network’s resets for a day', async () => {
    const t = await start();
    for (let i = 0; i < 12; i++) await signUpFrom(t.app, `10.3.0.${i}`, `p${i}@example.com`);
    mails = [];
    for (let i = 0; i < 12; i++) {
      // As if from later quarter hours, so that the limit on asking is not what stops it.
      await t.db.query(`DELETE FROM rate_limits WHERE key LIKE 'forgot:%'`);
      await forgot(t.app, '10.3.9.9', `p${i}@example.com`);
    }
    await soon();
    expect(mails).toHaveLength(10);
  });

  it('limits one network’s confirmations for a day, not only for an hour', async () => {
    const t = await start();
    for (let hour = 0; hour < 3; hour++) {
      for (let i = 0; i < 10; i++) await signUpFrom(t.app, '10.4.0.1', `h${hour}-${i}@example.com`);
      await t.db.query(`UPDATE rate_limits SET reset_at = now() - interval '1 second' WHERE key LIKE 'confirm-network-3600000:%'`);
    }
    expect(mails).toHaveLength(20);
  });

  it('holds part of the day’s total for the reset an established account hasn’t had', async () => {
    const t = await start({ email: EMAIL, mailPerDay: 6 });
    const cookies: string[] = [];
    for (let i = 0; i < 6; i++) cookies.push(cookieFrom(await signUpFrom(t.app, `10.2.0.${i}`, `p${i}@example.com`)));
    // Two thirds of six.
    expect(mails).toHaveLength(4);
    const refused = await resend(t.app, '10.2.1.1', cookies[5]!);
    expect(refused.status).toBe(429);
    expect(refused.body.error.message).toContain('today');
    const logged = vi.mocked(console.warn).mock.calls.flat().join('\n');
    expect(logged).toContain('daily limit on email is reached');
    expect(logged).not.toContain('@');
    // An account made today has no part of what is held.
    await forgot(t.app, '10.2.2.1', 'p0@example.com');
    expect(mails).toHaveLength(4);
    await older(t.db, 'p1@example.com');
    await older(t.db, 'p2@example.com');
    await older(t.db, 'p3@example.com');
    await forgot(t.app, '10.2.2.2', 'p1@example.com');
    // Its second today is not held for.
    await forgot(t.app, '10.2.2.3', 'p1@example.com');
    expect(mails).toHaveLength(5);
    await forgot(t.app, '10.2.2.4', 'p2@example.com');
    await forgot(t.app, '10.2.2.5', 'p3@example.com');
    // Never more than the total.
    expect(mails.slice(4).map((m) => m.to)).toEqual(['p1@example.com', 'p2@example.com']);
  });
});

describe('a mail service that is slow or failing', () => {
  it('keeps neither sign-up nor “forgot password” waiting', async () => {
    const t = await start();
    await signUp(t.app, 'a@example.com');
    vi.mocked(globalThis.fetch).mockImplementation(() => new Promise<Response>(() => {}));
    const time = async (url: string, body: object) => {
      const from = Date.now();
      expect((await visitor(t.app).post(url, body)).status).toBe(200);
      return Date.now() - from;
    };
    expect(await time('/api/auth/forgot', { email: 'a@example.com' })).toBeLessThan(3000);
    expect(await time('/api/auth/signup', { email: 'b@example.com', password: PASSWORD, name: 'B' })).toBeLessThan(3000);
  });

  it('logs a failure without the address, and keeps the reset link the person had', async () => {
    const t = await start();
    await signUp(t.app, 'a@example.com');
    const first = await resetToken(t.app, 'a@example.com');
    refuse = true;
    await visitor(t.app).post('/api/auth/forgot', { email: 'a@example.com' });
    const logged = vi.mocked(console.warn).mock.calls.flat().join('\n');
    expect(logged).toContain('reset email failed with status 500');
    expect(logged).not.toContain('a@example.com');
    expect((await reset(t.app, first)).status).toBe(200);
  });

  it('drops the older reset link once a newer one has gone', async () => {
    const t = await start();
    await signUp(t.app, 'a@example.com');
    const first = await resetToken(t.app, 'a@example.com');
    const second = await resetToken(t.app, 'a@example.com');
    expect((await reset(t.app, first)).status).toBe(400);
    expect((await reset(t.app, second)).status).toBe(200);
  });
});

describe('npm run unconfirmed', () => {
  async function run(db: Parameters<typeof unconfirmedCommand>[0], args: string[], answer = '') {
    const lines: string[] = [];
    const asked: string[] = [];
    const code = await unconfirmedCommand(db, args, (l) => lines.push(l), async (q) => { asked.push(q); return answer; });
    return { code, out: lines.join('\n'), asked };
  }

  it('lists unconfirmed accounts, and deletes named ones only after the typed words', async () => {
    const t = await start();
    const stale = await signUp(t.app, 'stale@example.com');
    await stale.upload('a.csv', 'a,b\nx,1\ny,2\n');
    await newViz(stale);
    await signUp(t.app, 'sure@example.com');
    await confirm(t.app, lastToken());
    // A guest's throwaway account is not one of these.
    await t.db.query(`INSERT INTO users (id, email, name) VALUES ('guest-1', 'guest-1@guest.invalid', 'Guest')`);
    await t.db.query(`UPDATE users SET created_at = now() - interval '40 days' WHERE id = $1`, [stale.id]);
    const count = async () => Number((await t.db.query('SELECT count(*) AS n FROM users'))[0]!.n);

    const list = await run(t.db, []);
    expect(list.out).toMatch(/stale@example\.com\s+40\s+\d{4}-\d\d-\d\d\s+1\s+0\.0\s+1\s+0\s+password/);
    expect(list.out).not.toContain('sure@example.com');
    expect(list.out).not.toContain('guest');
    expect(list.asked).toEqual([]);

    for (const args of [['--delete'], ['stale@example.com'], ['--delete', 'sure@example.com'], ['--delete', 'stale@example.com', 'nobody@example.com']]) {
      const refused = await run(t.db, args, 'delete 1');
      expect(refused.code).toBe(1);
      expect(refused.asked).toEqual([]);
    }
    expect((await run(t.db, ['--delete', 'stale@example.com'], 'yes')).out).toContain('Nothing was deleted');
    expect(await count()).toBe(3);

    const done = await run(t.db, ['--delete', 'Stale@example.com'], 'delete 1');
    expect(done.out).toContain('Deleted stale@example.com');
    expect(await count()).toBe(2);
    expect(await t.db.query('SELECT * FROM datasets WHERE owner_id = $1', [stale.id])).toEqual([]);
    expect(await t.db.query('SELECT * FROM visualizations WHERE owner_id = $1', [stale.id])).toEqual([]);
    // The assistant's records are in another database: what is owed there is noted, for the app to ask for.
    expect(await t.db.query('SELECT org_id, user_id FROM agent_removals')).toEqual([{ org_id: stale.id, user_id: '' }]);
    expect(await t.db.query(`SELECT 1 FROM audit_log WHERE user_id = $1 AND action = 'account_deleted'`, [stale.id])).toHaveLength(1);
  });

  it('says when an account has a password as well as a provider', async () => {
    const t = await start();
    const user = await signUp(t.app, 'a@example.com');
    await t.db.query(`INSERT INTO oauth_accounts (provider, provider_user_id, user_id) VALUES ('google','1',$1)`, [user.id]);
    expect((await run(t.db, [])).out).toContain('password, google');
  });

  it('reports an account it could not delete, and goes on with the rest', async () => {
    const t = await start();
    await signUp(t.app, 'a@example.com');
    await signUp(t.app, 'b@example.com');
    const transaction = t.db.transaction.bind(t.db);
    let calls = 0;
    vi.spyOn(t.db, 'transaction').mockImplementation((fn) =>
      calls++ === 0 ? Promise.reject(Object.assign(new Error('deadlock detected'), { code: '40P01' })) : transaction(fn));
    const done = await run(t.db, ['--delete', 'a@example.com', 'b@example.com'], 'delete 2');
    expect(done.code).toBe(1);
    expect(done.out).toContain('Could not delete a@example.com (database error 40P01)');
    expect(done.out).toContain('Deleted b@example.com');
  });

  it('leaves alone an account confirmed while the question was open', async () => {
    const t = await start();
    await signUp(t.app, 'a@example.com');
    const lines: string[] = [];
    await unconfirmedCommand(t.db, ['--delete', 'a@example.com'], (l) => lines.push(l), async () => {
      await confirm(t.app, lastToken());
      return 'delete 1';
    });
    expect(lines.join('\n')).toContain('Left alone');
    expect(await t.db.query('SELECT 1 FROM users')).toHaveLength(1);
  });
});
