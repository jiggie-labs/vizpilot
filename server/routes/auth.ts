import { randomUUID } from 'node:crypto';
import { Router, type RequestHandler } from 'express';
import { z } from 'zod';
import type { AuthProviders, User } from '../../shared/api';
import { audit } from '../audit';
import { confirmEmail, confirming, isUnconfirmed, markConfirmed, presentUser, sendConfirmation, takeMail } from '../auth/confirm';
import { sendResetLink } from '../auth/email';
import { authorizeUrl, clientFor, fetchProfile, type OAuthProfile, type Provider } from '../auth/oauth';
import { hashPassword, passwordChecker } from '../auth/passwords';
import { asking, finishCheck, RECHECK_STATE } from '../auth/recheck';
import { cookieOptions, endSession, newToken, readCookie, requireUser, sessionUser, sha256, startSession } from '../auth/sessions';
import type { Db } from '../db';
import { HttpError, notFound } from '../http/errors';
import { addressKey, limiters } from '../http/security';
import type { Services } from './shared';

const STATE_COOKIE = 'vp_oauth';
const RESET_MS = 60 * 60_000;

const email = z.string().trim().toLowerCase().pipe(z.email('Enter a valid email address.').max(254));
const password = z.string().min(8, 'Use at least 8 characters.').max(200);
const signup = z.object({ email, password, name: z.string().trim().min(1, 'Enter your name.').max(80) });
const login = z.object({ email: z.string().trim().toLowerCase().max(254), password: z.string().max(200) });

/**
 * The account for an OAuth sign-in: the linked one, the one with the same verified email that has no password, or a new one.
 * Only a provider makes an account without a password, from an address it verified, so no account with an unproven address is
 * ever joined. In each case the provider's verified address, if it is the account's, confirms it.
 */
async function oauthUser(db: Db, provider: Provider, profile: OAuthProfile): Promise<{ userId: string } | { refused: string }> {
  return db.transaction(async (tx) => {
    const [linked] = await tx.query('SELECT user_id FROM oauth_accounts WHERE provider = $1 AND provider_user_id = $2', [provider, profile.providerUserId]);
    if (linked) {
      if (profile.email) await markConfirmed(tx, linked.user_id, profile.email);
      return { userId: linked.user_id as string };
    }
    if (!profile.email) return { refused: 'oauth_unverified' };
    const [existing] = await tx.query('SELECT id, password_hash FROM users WHERE email = $1', [profile.email]);
    // Nobody has shown that whoever set this password owns the address: sign-up doesn't check it. Joining would let them
    // share the account of the person who does.
    if (existing?.password_hash) return { refused: 'oauth_use_password' };
    const userId: string = existing?.id ?? randomUUID();
    if (!existing) {
      await tx.query('INSERT INTO users (id, email, name) VALUES ($1,$2,$3)', [userId, profile.email, profile.name.slice(0, 80)]);
    }
    await tx.query('INSERT INTO oauth_accounts (provider, provider_user_id, user_id) VALUES ($1,$2,$3)', [provider, profile.providerUserId, userId]);
    await markConfirmed(tx, userId, profile.email);
    return { userId };
  });
}

export function authRoutes(services: Services) {
  const { db, config } = services;
  const limit = limiters(services);
  const router = Router();
  const check = passwordChecker(config.scryptCost);
  const { perAddress, perLogin, windowMs } = config.loginLimits;
  const byAddress = limit('login-address', perAddress, windowMs, { failuresOnly: true });
  const byReset = limit('reset', perAddress, windowMs, { failuresOnly: true });
  const byLogin = limit('login', perLogin, windowMs, {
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
    const user = await sessionUser(db, req);
    res.json({ user: user && (await presentUser(db, config, user)), providers, limits: { maxRows, maxColumns, maxBytes } });
  });

  router.post('/api/auth/signup', limit('signup', 20, windowMs), async (req, res) => {
    const body = signup.parse(req.body);
    const user: User = { id: randomUUID(), email: body.email, name: body.name };
    const hash = await hashPassword(body.password, config.scryptCost);
    const rows = await db.query(
      'INSERT INTO users (id, email, name, password_hash) VALUES ($1,$2,$3,$4) ON CONFLICT (email) DO NOTHING RETURNING id',
      [user.id, user.email, user.name, hash],
    );
    if (!rows.length) throw new HttpError(409, 'email_taken', 'You already have an account with that email. Please sign in.');
    await startSession(db, config, req, res, user.id);
    await audit(db, user.id, 'signup');
    // The account works whatever becomes of the mail: there is a button to send another.
    if (confirming(config)) await sendConfirmation(db, config, user, addressKey(req));
    res.json({ user: await presentUser(db, config, user) });
  });

  router.post('/api/auth/login', byAddress, byLogin, async (req, res) => {
    const body = login.parse(req.body);
    const [row] = await db.query('SELECT id, email, name, password_hash FROM users WHERE email = $1', [body.email]);
    if (!(await check(body.password, row?.password_hash))) {
      await audit(db, row?.id ?? null, 'login_failed');
      throw new HttpError(401, 'wrong_credentials', 'The email or password is not right.');
    }
    await startSession(db, config, req, res, row!.id);
    await audit(db, row!.id, 'login');
    res.json({ user: await presentUser(db, config, row as User) });
  });

  router.post('/api/auth/logout', async (req, res) => {
    const userId = await endSession(db, config, req, res);
    if (userId) await audit(db, userId, 'logout');
    res.json({ ok: true });
  });

  router.post('/api/auth/forgot', limit('forgot', perLogin, windowMs), async (req, res) => {
    const body = z.object({ email }).parse(req.body);
    // With real email, every answer takes about as long, so the time doesn't say whether the address has an account.
    const atLeast = new Promise((resolve) => setTimeout(resolve, config.email ? 800 : 0));
    let devLink: string | undefined;
    const [user] = await db.query('SELECT id FROM users WHERE email = $1', [body.email]);
    if (user) await audit(db, user.id, 'password_reset_requested');
    // With no way to deliver a link there is none to make. In development it is handed back instead.
    // However many networks ask, one inbox gets only so many. Past that the last link stays good, and the answer is the same.
    const mayMail = async () => !config.email || takeMail(db, config, [{ name: 'reset-address', key: body.email, limit: 3, windowMs: 60 * 60_000 }]);
    if (user && config.appUrl && (config.email || !config.production) && (await mayMail())) {
      const token = newToken();
      await db.query('DELETE FROM password_resets WHERE user_id = $1 OR expires_at < now()', [user.id]);
      await db.query('INSERT INTO password_resets (token_hash, user_id, expires_at) VALUES ($1,$2,$3)', [
        sha256(token), user.id, new Date(Date.now() + RESET_MS),
      ]);
      // After the #, which browsers don't send to servers, so the token stays out of request logs.
      const link = `${config.appUrl}/reset#token=${token}`;
      await sendResetLink(config, body.email, link);
      if (!config.email && !config.production) devLink = link;
    }
    await atLeast;
    res.json({ ok: true, ...(devLink && { devLink }) });
  });

  router.post('/api/auth/reset', byReset, async (req, res) => {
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
      // Using a mailed link shows the address is theirs. Without email no link is mailed.
      if (config.email) await markConfirmed(tx, row.user_id);
      await tx.query('DELETE FROM email_confirmations WHERE user_id = $1', [row.user_id]);
      return row.user_id as string;
    });
    if (!done) throw new HttpError(400, 'bad_token', 'This reset link has expired or was already used. Ask for a new one.');
    await audit(db, done, 'password_reset');
    res.json({ ok: true });
  });

  router.post('/api/auth/confirm/send', requireUser(db), async (req, res) => {
    if (!confirming(config)) throw notFound();
    if (!(await isUnconfirmed(db, config, req.user!.id))) return res.json({ ok: true });
    const result = await sendConfirmation(db, config, req.user!, addressKey(req));
    if (result === 'limited') throw new HttpError(429, 'too_many', 'Several emails were sent already. Check your inbox and spam folder, or try again later.');
    if (result === 'failed') throw new HttpError(502, 'not_sent', 'The email could not be sent. Please try again later.');
    res.json({ ok: true });
  });

  // A change, not a link that acts when opened: mail scanners open links. It needs no session and starts none.
  router.post('/api/auth/confirm', limit('confirm', perAddress, windowMs, { failuresOnly: true }), async (req, res) => {
    const body = z.object({ token: z.string().min(1).max(200) }).parse(req.body);
    const userId = await confirmEmail(db, body.token);
    if (!userId) throw new HttpError(400, 'bad_token', 'This link has expired or was already used. Sign in to check, or to ask for a new one.');
    await audit(db, userId, 'email_confirmed');
    res.json({ ok: true });
  });

  const providerFor = (name: unknown) => {
    if (name !== 'google' && name !== 'github') throw notFound();
    const provider: Provider = name;
    return { provider, ...clientFor(config, provider) };
  };
  const stateCookie = () => ({ ...cookieOptions(config), path: '/api/auth/oauth' });

  router.get('/api/auth/oauth/:provider/start', (req, res) => {
    const { provider, client, redirectUri } = providerFor(req.params.provider);
    if (!client) return res.redirect('/login?error=oauth_unavailable');
    const state = newToken();
    res.cookie(STATE_COOKIE, `${provider}.${state}`, { ...stateCookie(), maxAge: 10 * 60_000 });
    res.redirect(authorizeUrl(provider, client, redirectUri, state));
  });

  // Confirming before a deletion comes back to the sign-in callback, marked by its state. Those are counted.
  const isRecheck = (state: unknown): state is string => typeof state === 'string' && state.startsWith(RECHECK_STATE);
  const byRecheck = limit('recheck-callback', 30, windowMs);
  const countRechecks: RequestHandler = (req, res, next) => (isRecheck(req.query.state) ? byRecheck(req, res, next) : next());

  router.get('/api/auth/oauth/:provider/callback', countRechecks, async (req, res) => {
    const { provider, client, redirectUri } = providerFor(req.params.provider);
    const { code, state } = req.query;
    // A signed-in person confirming it is them, not a sign-in: the same address, as each provider has only the one.
    if (isRecheck(state)) {
      const user = await sessionUser(db, req);
      const result = client && user
        ? await finishCheck(db, config, res, asking(req, user.id), provider, client, redirectUri, { state, code, error: req.query.error })
        : null;
      // Only for a check that was waiting, so that asking for this address over and over writes nothing.
      if (result) await audit(db, user!.id, result === 'ok' ? 'recheck_confirmed' : 'recheck_refused');
      return res.redirect(`/account?recheck=${result ?? 'failed'}`);
    }
    const expected = readCookie(req, STATE_COOKIE);
    res.clearCookie(STATE_COOKIE, stateCookie());
    const fail = (code: string) => res.redirect(`/login?error=${code}`);
    if (!client) return fail('oauth_unavailable');
    if (typeof state !== 'string' || !expected || expected !== `${provider}.${state}`) return fail('oauth_state');
    if (typeof code !== 'string' || !code) return fail('oauth_failed');
    let found: Awaited<ReturnType<typeof oauthUser>>;
    try {
      found = await oauthUser(db, provider, await fetchProfile(provider, client, redirectUri, code));
    } catch (error) {
      console.warn(`OAuth sign-in with ${provider} failed: ${error instanceof Error ? error.message : 'error'}`);
      return fail('oauth_failed');
    }
    if ('refused' in found) {
      await audit(db, null, 'oauth_refused');
      return fail(found.refused);
    }
    await startSession(db, config, req, res, found.userId);
    await audit(db, found.userId, 'oauth_login');
    res.redirect('/');
  });

  return router;
}
