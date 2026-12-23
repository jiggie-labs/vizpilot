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

export function readCookie(req: Request, name: string): string | null {
  for (const part of (req.headers.cookie ?? '').split(';')) {
    const eq = part.indexOf('=');
    if (eq > 0 && part.slice(0, eq).trim() === name) return part.slice(eq + 1).trim();
  }
  return null;
}

export const cookieOptions = (config: Config): CookieOptions => ({ httpOnly: true, sameSite: 'lax', secure: config.production, path: '/' });

export async function startSession(q: Queryable, config: Config, res: Response, userId: string): Promise<void> {
  const token = newToken();
  await q.query('DELETE FROM sessions WHERE expires_at < now()');
  await q.query('INSERT INTO sessions (id, user_id, expires_at) VALUES ($1,$2,$3)', [sha256(token), userId, new Date(Date.now() + TTL_MS)]);
  res.cookie(SESSION_COOKIE, token, { ...cookieOptions(config), maxAge: TTL_MS });
}

export async function endSession(q: Queryable, config: Config, req: Request, res: Response): Promise<void> {
  const token = readCookie(req, SESSION_COOKIE);
  res.clearCookie(SESSION_COOKIE, cookieOptions(config));
  if (token) await q.query('DELETE FROM sessions WHERE id = $1', [sha256(token)]);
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
