import { randomUUID } from 'node:crypto';
import { Router, type RequestHandler } from 'express';
import { z } from 'zod';
import type { AuthProviders, User } from '../../shared/api';
import { audit } from '../audit';
import { confirmEmail, confirming, findLink, isUnconfirmed, markConfirmed, presentUser, sendConfirmation, takeMail } from '../auth/confirm';
import { sendResetLink } from '../auth/email';
import { authorizeUrl, clientFor, fetchProfile, type OAuthProfile, type Provider } from '../auth/oauth';
import { hashPassword, passwordChecker } from '../auth/passwords';
import { asking, finishCheck, RECHECK_STATE } from '../auth/recheck';
import { clearExpiredSessions, cookieOptions, endSession, newToken, readCookie, requireUser, sessionUser, sha256, startSession } from '../auth/sessions';
import { lockUser, type Db } from '../db';
import { HttpError, notFound } from '../http/errors';
import { addressKey, limiters } from '../http/security';
import type { Services } from './shared';

const STATE_COOKIE = 'vp_oauth';
const RESET_MS = 60 * 60_000;
/** The longest that sign-up waits for the mail, and how long "forgot password" always takes. */
const MAIL_GRACE_MS = 800;

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Lets a mail go on its way without the answer waiting for it. Cloud Run may give it little processor time once the answer
 * is out, so it can be late or time out: what fails is logged, without the address, and there is always a way to ask again.
 */
const sending = (kind: string, work: Promise<unknown>): Promise<void> =>
  work.then(() => {}, (error) => console.warn(`A ${kind} email could not be sent: ${error instanceof Error ? error.name : 'error'}`));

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
    // Locked until the link is in: a password reset or deletion of the account waits, or has been waited for.
    const [existing] = await tx.query('SELECT id, password_hash FROM users WHERE email = $1 FOR NO KEY UPDATE', [profile.email]);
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
    await clearExpiredSessions(db);
    // Together, so that the first session can't come after someone else has reset the password.
    const made = await db.transaction(async (tx) => {
      const rows = await tx.query(
        'INSERT INTO users (id, email, name, password_hash) VALUES ($1,$2,$3,$4) ON CONFLICT (email) DO NOTHING RETURNING id',
        [user.id, user.email, user.name, hash],
      );
      if (rows.length) await startSession(tx, config, req, res, user.id);
      return rows.length > 0;
    });
    if (!made) throw new HttpError(409, 'email_taken', 'You already have an account with that email. Please sign in.');
    await audit(db, user.id, 'signup');
    // The account works whatever becomes of the mail: there is a button to send another.
    if (confirming(config)) {
      await Promise.race([sending('confirmation', sendConfirmation(db, config, user, addressKey(req))), pause(MAIL_GRACE_MS)]);
    }
    res.json({ user: await presentUser(db, config, user) });
  });

  router.post('/api/auth/login', byAddress, byLogin, async (req, res) => {
    const body = login.parse(req.body);
    const [row] = await db.query('SELECT id, email, name, password_hash FROM users WHERE email = $1', [body.email]);
    const wrong = async () => {
      await audit(db, row?.id ?? null, 'login_failed');
      return new HttpError(401, 'wrong_credentials', 'The email or password is not right.');
    };
    if (!(await check(body.password, row?.password_hash))) throw await wrong();
    await clearExpiredSessions(db);
    // Checking takes a while. A password reset meanwhile has ended every session, and this one must not come after it: so
    // the hash is looked at again, and the account held until the session is in.
    const started = await db.transaction(async (tx) => {
      const same = await tx.query('SELECT 1 AS ok FROM users WHERE id = $1 AND password_hash = $2 FOR NO KEY UPDATE', [row!.id, row!.password_hash]);
      if (same.length) await startSession(tx, config, req, res, row!.id);
      return same.length > 0;
    });
    if (!started) throw await wrong();
    await audit(db, row!.id, 'login');
    res.json({ user: await presentUser(db, config, row as User) });
  });

  router.post('/api/auth/logout', async (req, res) => {
    const userId = await endSession(db, config, req, res);
    if (userId) await audit(db, userId, 'logout');
    res.json({ ok: true });
  });

  /** Makes a reset link and mails it. In development without email, returns it instead. */
  async function resetLink(
    { id: userId, established }: { id: string; established: boolean }, address: string, network: string,
  ): Promise<string | undefined> {
    await audit(db, userId, 'password_reset_requested');
    // With no way to deliver a link there is none to make.
    if (!config.appUrl || (!config.email && config.production)) return;
    // Past a limit on mail, the last link stays good, and the answer is the same.
    if (config.email && (await takeMail(db, config, { kind: 'reset', email: address, network, established })) !== 'ok') return;
    const token = newToken();
    const expires = new Date(Date.now() + RESET_MS);
    await db.query('DELETE FROM password_resets WHERE expires_at < now()');
    await db.query('INSERT INTO password_resets (token_hash, user_id, expires_at) VALUES ($1,$2,$3)', [sha256(token), userId, expires]);
    // After the #, which browsers don't send to servers, so the token stays out of request logs.
    const link = `${config.appUrl}/reset#token=${token}`;
    const sent = await sendResetLink(config, address, link);
    // Older links go only once this one is on its way: a mail that fails leaves the person the link they had.
    if (sent || !config.email) await db.query('DELETE FROM password_resets WHERE user_id = $1 AND expires_at < $2', [userId, expires]);
    return config.email ? undefined : link;
  }

  router.post('/api/auth/forgot', limit('forgot', perLogin, windowMs), async (req, res) => {
    const body = z.object({ email }).parse(req.body);
    // With real email every answer takes this long, account or not, and never longer for a slow mail service.
    const atLeast = pause(config.email ? MAIL_GRACE_MS : 0);
    const [user] = await db.query<{ id: string; established: boolean }>(
      `SELECT id, created_at < now() - interval '1 day' AS established FROM users WHERE email = $1`, [body.email],
    );
    let devLink: string | undefined;
    if (user && config.email) void sending('reset', resetLink(user, body.email, addressKey(req)));
    else if (user) devLink = await resetLink(user, body.email, addressKey(req));
    await atLeast;
    res.json({ ok: true, ...(devLink && { devLink }) });
  });

  router.post('/api/auth/reset', byReset, async (req, res) => {
    const body = z.object({ token: z.string().min(1).max(200), password }).parse(req.body);
    const hash = await hashPassword(body.password, config.scryptCost);
    const spent = () => new HttpError(400, 'bad_token', 'This reset link has expired or was already used. Ask for a new one.');
    const [found] = await db.query('SELECT user_id FROM password_resets WHERE token_hash = $1', [sha256(body.token)]);
    if (!found) throw spent();
    const done = await db.transaction(async (tx) => {
      // The account first, the order everything else takes.
      await lockUser(tx, found.user_id);
      const [row] = await tx.query(
        'UPDATE password_resets SET used_at = now() WHERE token_hash = $1 AND used_at IS NULL AND expires_at > now() RETURNING user_id',
        [sha256(body.token)],
      );
      if (!row) return false;
      await tx.query('UPDATE users SET password_hash = $1 WHERE id = $2', [hash, row.user_id]);
      await tx.query('DELETE FROM sessions WHERE user_id = $1', [row.user_id]);
      await tx.query('DELETE FROM password_resets WHERE user_id = $1 AND token_hash <> $2', [row.user_id, sha256(body.token)]);
      // Using a mailed link shows the address is theirs. Without email no link is mailed.
      if (config.email) await markConfirmed(tx, row.user_id);
      await tx.query('DELETE FROM email_confirmations WHERE user_id = $1', [row.user_id]);
      return row.user_id as string;
    });
    if (!done) throw spent();
    await audit(db, done, 'password_reset');
    res.json({ ok: true });
  });

  router.post('/api/auth/confirm/send', requireUser(db), async (req, res) => {
    if (!confirming(config)) throw notFound();
    if (!(await isUnconfirmed(db, config, req.user!.id))) return res.json({ ok: true });
    const result = await sendConfirmation(db, config, req.user!, addressKey(req));
    if (result === 'limited') throw new HttpError(429, 'too_many', 'Several emails were sent already. Check your inbox and spam folder, or try again later.');
    if (result === 'capped') throw new HttpError(429, 'too_many', 'No more email can be sent today. Please try again tomorrow.');
    if (result === 'failed') throw new HttpError(502, 'not_sent', 'The email could not be sent. Please try again later.');
    res.json({ ok: true });
  });

  const confirmation = z.object({ token: z.string().min(1).max(200), password: z.string().max(200).optional() });
  const deadLink = () => new HttpError(400, 'bad_token', 'This link has expired or was already used. Sign in to check, or to ask for a new one.');

  /** Finds whose link it is, and names that account for the sign-in limits, which count by address. */
  const theLink: RequestHandler = async (req, res, next) => {
    const body = confirmation.parse(req.body);
    const found = await findLink(db, body.token);
    if (!found) throw deadLink();
    res.locals.link = found;
    req.body = { ...body, email: found.email };
    next();
  };
  // A password tried here is a password tried at sign-in: the same limits, out of the same counts.
  const ifPassword = (limiter: RequestHandler): RequestHandler => (req, res, next) =>
    req.body.password === undefined ? next() : limiter(req, res, next);

  // A change, not a link that acts when opened: mail scanners open links. It starts no session. Whoever opens the link has
  // the inbox, and that is not enough: someone else may have made the account with their address. So it also takes being
  // signed in to the account, or its password.
  router.post(
    '/api/auth/confirm',
    limit('confirm', perAddress, windowMs, { failuresOnly: true }),
    theLink,
    ifPassword(byAddress),
    ifPassword(byLogin),
    async (req, res) => {
      const { token, password: given } = confirmation.parse(req.body);
      const { userId, passwordHash } = res.locals.link as NonNullable<Awaited<ReturnType<typeof findLink>>>;
      let checked: string | undefined;
      // An account without a password was made by Google or GitHub, for an address they verified.
      if (passwordHash && (await sessionUser(db, req))?.id !== userId) {
        if (given === undefined) throw new HttpError(403, 'password_needed', 'Enter the password of this account to confirm it.');
        if (!(await check(given, passwordHash))) {
          await audit(db, userId, 'login_failed');
          throw new HttpError(403, 'wrong_password', 'The password is not right.');
        }
        checked = passwordHash;
      }
      if (!(await confirmEmail(db, userId, token, checked))) throw deadLink();
      await audit(db, userId, 'email_confirmed');
      res.json({ ok: true });
    },
  );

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
  // The browser is on its way back from the provider, so it gets the page, not an error as JSON.
  const byRecheck = limit('recheck-callback', 30, windowMs, { over: (_req, res) => res.redirect('/account?recheck=too_many') });
  const countRechecks: RequestHandler = (req, res, next) => (isRecheck(req.query.state) ? byRecheck(req, res, next) : next());

  router.get('/api/auth/oauth/:provider/callback', countRechecks, async (req, res) => {
    const { provider, client, redirectUri } = providerFor(req.params.provider);
    const { code, state } = req.query;
    // A signed-in person confirming it is them, not a sign-in: the same address, as each provider has only the one.
    if (isRecheck(state)) {
      const user = await sessionUser(db, req);
      const result = client && user
        ? await finishCheck(db, config, res, asking(config, req, user.id), provider, client, redirectUri, { state, code, error: req.query.error })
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
    await clearExpiredSessions(db);
    await startSession(db, config, req, res, found.userId);
    await audit(db, found.userId, 'oauth_login');
    res.redirect('/');
  });

  return router;
}
