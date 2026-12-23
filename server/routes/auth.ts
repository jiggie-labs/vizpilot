import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import type { AuthProviders, User } from '../../shared/api';
import { sendResetLink } from '../auth/email';
import { authorizeUrl, fetchProfile, type OAuthProfile, type Provider } from '../auth/oauth';
import { hashPassword, passwordChecker } from '../auth/passwords';
import { cookieOptions, endSession, newToken, readCookie, sessionUser, sha256, startSession } from '../auth/sessions';
import type { Db } from '../db';
import { HttpError, notFound } from '../http/errors';
import { addressKey, limiter } from '../http/security';
import type { Services } from './shared';

const STATE_COOKIE = 'vp_oauth';
const RESET_MS = 60 * 60_000;

const email = z.string().trim().toLowerCase().pipe(z.email('Enter a valid email address.').max(254));
const password = z.string().min(8, 'Use at least 8 characters.').max(200);
const signup = z.object({ email, password, name: z.string().trim().min(1, 'Enter your name.').max(80) });
const login = z.object({ email: z.string().trim().toLowerCase().max(254), password: z.string().max(200) });

/** The account for an OAuth sign-in: the linked one, the one with the same verified email, or a new one. */
async function oauthUser(db: Db, provider: Provider, profile: OAuthProfile): Promise<string | null> {
  return db.transaction(async (tx) => {
    const [linked] = await tx.query('SELECT user_id FROM oauth_accounts WHERE provider = $1 AND provider_user_id = $2', [provider, profile.providerUserId]);
    if (linked) return linked.user_id as string;
    if (!profile.email) return null;
    const [existing] = await tx.query('SELECT id FROM users WHERE email = $1', [profile.email]);
    const userId: string = existing?.id ?? randomUUID();
    if (!existing) {
      await tx.query('INSERT INTO users (id, email, name) VALUES ($1,$2,$3)', [userId, profile.email, profile.name.slice(0, 80)]);
    }
    await tx.query('INSERT INTO oauth_accounts (provider, provider_user_id, user_id) VALUES ($1,$2,$3)', [provider, profile.providerUserId, userId]);
    return userId;
  });
}

export function authRoutes({ db, config }: Services) {
  const router = Router();
  const check = passwordChecker(config.scryptCost);
  const { perAddress, perLogin, windowMs } = config.loginLimits;
  const byAddress = limiter(perAddress, windowMs, { failuresOnly: true });
  const byLogin = limiter(perLogin, windowMs, {
    failuresOnly: true,
    key: (req) => `${addressKey(req)} ${String(req.body?.email ?? '').trim().toLowerCase().slice(0, 254)}`,
  });
  const providers: AuthProviders = {
    google: Boolean(config.google && config.appUrl),
    github: Boolean(config.github && config.appUrl),
    email: Boolean(config.email && config.appUrl),
  };

  router.get('/api/auth/me', async (req, res) => {
    const { maxRows, maxColumns, maxBytes } = config;
    res.json({ user: await sessionUser(db, req), providers, limits: { maxRows, maxColumns, maxBytes } });
  });

  router.post('/api/auth/signup', limiter(20, windowMs, { failuresOnly: false }), async (req, res) => {
    const body = signup.parse(req.body);
    const user: User = { id: randomUUID(), email: body.email, name: body.name };
    const hash = await hashPassword(body.password, config.scryptCost);
    const rows = await db.query(
      'INSERT INTO users (id, email, name, password_hash) VALUES ($1,$2,$3,$4) ON CONFLICT (email) DO NOTHING RETURNING id',
      [user.id, user.email, user.name, hash],
    );
    if (!rows.length) throw new HttpError(409, 'email_taken', 'There is already an account with that email. Sign in instead.');
    await startSession(db, config, res, user.id);
    res.json({ user });
  });

  router.post('/api/auth/login', byAddress, byLogin, async (req, res) => {
    const body = login.parse(req.body);
    const [row] = await db.query('SELECT id, email, name, password_hash FROM users WHERE email = $1', [body.email]);
    if (!(await check(body.password, row?.password_hash))) {
      throw new HttpError(401, 'wrong_credentials', 'The email or password is not right.');
    }
    await startSession(db, config, res, row!.id);
    res.json({ user: { id: row!.id, email: row!.email, name: row!.name } });
  });

  router.post('/api/auth/logout', async (req, res) => {
    await endSession(db, config, req, res);
    res.json({ ok: true });
  });

  router.post('/api/auth/forgot', limiter(perLogin, windowMs), async (req, res) => {
    const body = z.object({ email }).parse(req.body);
    // With real email, every answer takes about as long, so the time doesn't say whether the address has an account.
    const atLeast = new Promise((resolve) => setTimeout(resolve, config.email ? 800 : 0));
    let devLink: string | undefined;
    const [user] = await db.query('SELECT id FROM users WHERE email = $1', [body.email]);
    if (user && config.appUrl) {
      const token = newToken();
      await db.query('DELETE FROM password_resets WHERE user_id = $1 OR expires_at < now()', [user.id]);
      await db.query('INSERT INTO password_resets (token_hash, user_id, expires_at) VALUES ($1,$2,$3)', [
        sha256(token), user.id, new Date(Date.now() + RESET_MS),
      ]);
      const link = `${config.appUrl}/reset?token=${token}`;
      await sendResetLink(config, body.email, link);
      if (!config.email && !config.production) devLink = link;
    }
    await atLeast;
    res.json({ ok: true, ...(devLink && { devLink }) });
  });

  router.post('/api/auth/reset', byAddress, async (req, res) => {
    const body = z.object({ token: z.string().min(1).max(200), password }).parse(req.body);
    const hash = await hashPassword(body.password, config.scryptCost);
    const done = await db.transaction(async (tx) => {
      const [row] = await tx.query(
        'UPDATE password_resets SET used_at = now() WHERE token_hash = $1 AND used_at IS NULL AND expires_at > now() RETURNING user_id',
        [sha256(body.token)],
      );
      if (!row) return false;
      await tx.query('UPDATE users SET password_hash = $1 WHERE id = $2', [hash, row.user_id]);
      await tx.query('DELETE FROM sessions WHERE user_id = $1', [row.user_id]);
      return true;
    });
    if (!done) throw new HttpError(400, 'bad_token', 'This reset link has expired or was already used. Ask for a new one.');
    res.json({ ok: true });
  });

  const clientFor = (name: string) => {
    if (name !== 'google' && name !== 'github') throw notFound();
    const provider: Provider = name;
    const client = config[provider];
    return { provider, client: client && config.appUrl ? client : null, redirectUri: `${config.appUrl}/api/auth/oauth/${provider}/callback` };
  };
  const stateCookie = () => ({ ...cookieOptions(config), path: '/api/auth/oauth' });

  router.get('/api/auth/oauth/:provider/start', (req, res) => {
    const { provider, client, redirectUri } = clientFor(String(req.params.provider));
    if (!client) return res.redirect('/login?error=oauth_unavailable');
    const state = newToken();
    res.cookie(STATE_COOKIE, `${provider}.${state}`, { ...stateCookie(), maxAge: 10 * 60_000 });
    res.redirect(authorizeUrl(provider, client, redirectUri, state));
  });

  router.get('/api/auth/oauth/:provider/callback', async (req, res) => {
    const { provider, client, redirectUri } = clientFor(String(req.params.provider));
    const expected = readCookie(req, STATE_COOKIE);
    res.clearCookie(STATE_COOKIE, stateCookie());
    const fail = (code: string) => res.redirect(`/login?error=${code}`);
    if (!client) return fail('oauth_unavailable');
    const { code, state } = req.query;
    if (typeof state !== 'string' || !expected || expected !== `${provider}.${state}`) return fail('oauth_state');
    if (typeof code !== 'string' || !code) return fail('oauth_failed');
    let userId: string | null;
    try {
      userId = await oauthUser(db, provider, await fetchProfile(provider, client, redirectUri, code));
    } catch (error) {
      console.warn(`OAuth sign-in with ${provider} failed: ${error instanceof Error ? error.message : 'error'}`);
      return fail('oauth_failed');
    }
    if (!userId) return fail('oauth_unverified');
    await startSession(db, config, res, userId);
    res.redirect('/');
  });

  return router;
}
