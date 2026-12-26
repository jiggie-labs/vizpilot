import { createHash, randomBytes } from 'node:crypto';
import type { CookieOptions, Request, RequestHandler, Response } from 'express';
import type { User } from '../../shared/api';
import type { Config } from '../config';
import type { Db, Queryable } from '../db';
import { unauthorized } from '../http/errors';

export const SESSION_COOKIE = 'vp_session';
const TTL_MS = 30 * 24 * 60 * 60_000;

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: User;
    }
  }
}

export const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');
export const newToken = () => randomBytes(32).toString('base64url');

/**
 * Only the space and tab that HTTP allows around a cookie. `trim()` takes a non-breaking space too, so a cookie that another
 * subdomain named with one before `__Host-`, which browsers then don't protect, would be read as the real one.
 */
const unpadded = (text: string) => text.replace(/^[ \t]+|[ \t]+$/g, '');

export function readCookie(req: Request, name: string): string | null {
  for (const part of (req.headers.cookie ?? '').split(';')) {
    const eq = part.indexOf('=');
    if (eq > 0 && unpadded(part.slice(0, eq)) === name) return unpadded(part.slice(eq + 1));
  }
  return null;
}

export const cookieOptions = (config: Config): CookieOptions => ({ httpOnly: true, sameSite: 'lax', secure: config.production, path: '/' });

/** "Firefox on Windows". Only this much of the browser's description of itself is kept. */
export function deviceLabel(userAgent: string | undefined): string {
  const ua = userAgent ?? '';
  const browser = [['Edg', 'Edge'], ['OPR/', 'Opera'], ['Firefox/', 'Firefox'], ['FxiOS', 'Firefox'], ['CriOS', 'Chrome'], ['Chrome/', 'Chrome'], ['Safari/', 'Safari']]
    .find(([mark]) => ua.includes(mark!))?.[1];
  const system = [['iPhone', 'iPhone'], ['iPad', 'iPad'], ['Android', 'Android'], ['Windows', 'Windows'], ['Mac OS X', 'Mac'], ['CrOS', 'ChromeOS'], ['Linux', 'Linux']]
    .find(([mark]) => ua.includes(mark!))?.[1];
  return browser ? `${browser}${system ? ` on ${system}` : ''}` : 'Unknown browser';
}

/** What a session is called outside the server. It can't be turned back into the cookie. */
export const sessionHandle = (storedId: string) => storedId.slice(0, 16);

/** What the sessions table knows the one asking by. */
export const sessionId = (req: Request): string | null => {
  const token = readCookie(req, SESSION_COOKIE);
  return token ? sha256(token) : null;
};

export const currentSession = (req: Request): string | null => {
  const id = sessionId(req);
  return id ? sessionHandle(id) : null;
};

/** Apart from `startSession`, which may be inside a transaction: there, rows of other accounts could deadlock it. */
export const clearExpiredSessions = (db: Db) => db.query('DELETE FROM sessions WHERE expires_at < now()');

export async function startSession(q: Queryable, config: Config, req: Request, res: Response, userId: string): Promise<void> {
  const token = newToken();
  await q.query('INSERT INTO sessions (id, user_id, expires_at, device) VALUES ($1,$2,$3,$4)', [
    sha256(token), userId, new Date(Date.now() + TTL_MS), deviceLabel(req.headers['user-agent']),
  ]);
  res.cookie(SESSION_COOKIE, token, { ...cookieOptions(config), maxAge: TTL_MS });
}

export const clearSessionCookie = (config: Config, res: Response) => void res.clearCookie(SESSION_COOKIE, cookieOptions(config));

/** Returns whose session it was, if there was one. */
export async function endSession(q: Queryable, config: Config, req: Request, res: Response): Promise<string | null> {
  const token = readCookie(req, SESSION_COOKIE);
  clearSessionCookie(config, res);
  if (!token) return null;
  const [ended] = await q.query('DELETE FROM sessions WHERE id = $1 RETURNING user_id', [sha256(token)]);
  return ended?.user_id ?? null;
}

export async function sessionUser(q: Queryable, req: Request): Promise<User | null> {
  const token = readCookie(req, SESSION_COOKIE);
  if (!token) return null;
  const [row] = await q.query<User>(
    'SELECT u.id, u.email, u.name FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.id = $1 AND s.expires_at > now()',
    [sha256(token)],
  );
  return row ?? null;
}

export function requireUser(db: Db): RequestHandler {
  return async (req, _res, next) => {
    const user = await sessionUser(db, req);
    if (!user) throw unauthorized();
    req.user = user;
    next();
  };
}
