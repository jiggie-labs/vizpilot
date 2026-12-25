/**
 * Showing that the address of an account belongs to whoever uses it. All of it is off until email can be sent
 * (`confirming`): nothing is asked, shown or refused.
 *
 * An address is confirmed by a link mailed to it, by a password reset (which also takes a link mailed to it), or by signing
 * in with Google or GitHub with that same verified address. Nothing is ever locked or deleted for not being confirmed: it is
 * only needed to publish.
 */
import type { User } from '../../shared/api';
import type { Config } from '../config';
import type { Db, Queryable } from '../db';
import { DbLimitStore } from '../http/limit-store';
import { sendConfirmLink } from './email';
import { newToken, sha256 } from './sessions';

const LINK_MS = 24 * 60 * 60_000;
const HOUR = 60 * 60_000;

/** Whether this app asks for addresses to be confirmed: it can send mail, and knows its own address to link to. */
export const confirming = (config: Config) => Boolean(config.email && config.appUrl);

/** True only while confirming is on, so that callers need not ask twice. */
export async function isUnconfirmed(q: Queryable, config: Config, userId: string): Promise<boolean> {
  if (!confirming(config)) return false;
  const [row] = await q.query('SELECT email_verified_at FROM users WHERE id = $1', [userId]);
  return Boolean(row) && row!.email_verified_at === null;
}

/** The account as the browser is told it. */
export async function presentUser(q: Queryable, config: Config, { id, email, name }: User): Promise<User> {
  return { id, email, name, ...((await isUnconfirmed(q, config, id)) && { unconfirmed: true }) };
}

/** `email`, when given, must still be the account's: what was proven is that one address. */
export async function markConfirmed(q: Queryable, userId: string, email?: string): Promise<void> {
  await q.query(
    'UPDATE users SET email_verified_at = now() WHERE id = $1 AND email_verified_at IS NULL AND ($2::text IS NULL OR email = $2)',
    [userId, email ?? null],
  );
}

export interface Allowance {
  name: string;
  key: string;
  limit: number;
  windowMs: number;
}

/**
 * Counts one more mail against each allowance, in turn, and stops at the first that is used up. So one network that has had
 * its share doesn't go on using up an address's.
 */
export async function takeMail(db: Db, config: Config, allowances: Allowance[]): Promise<boolean> {
  for (const { name, key, limit, windowMs } of allowances) {
    const store = new DbLimitStore(db, name, config.agents?.passKey ?? 'vizpilot');
    store.init({ windowMs } as Parameters<DbLimitStore['init']>[0]);
    if ((await store.increment(key)).totalHits > limit) return false;
  }
  return true;
}

/**
 * Mails a new link to the account's address. Earlier links stay good until they run out, or one is used.
 * `network` is who asked: so that the app can't be used to fill someone's inbox, sending is counted by it, by the account
 * and by the address, which outlasts deleting the account and signing up again.
 */
export async function sendConfirmation(
  db: Db, config: Config, user: { id: string; email: string }, network: string,
): Promise<'sent' | 'limited' | 'failed'> {
  const allowed = await takeMail(db, config, [
    { name: 'confirm-network', key: network, limit: 10, windowMs: HOUR },
    { name: 'confirm-account', key: user.id, limit: 3, windowMs: HOUR },
    { name: 'confirm-address', key: user.email, limit: 6, windowMs: 24 * HOUR },
  ]);
  if (!allowed) return 'limited';
  const token = newToken();
  await db.query('DELETE FROM email_confirmations WHERE expires_at < now()');
  await db.query('INSERT INTO email_confirmations (token_hash, user_id, email, expires_at) VALUES ($1,$2,$3,$4)', [
    sha256(token), user.id, user.email, new Date(Date.now() + LINK_MS),
  ]);
  // After the #, which browsers don't send to servers, so the token stays out of request logs.
  return (await sendConfirmLink(config, user.email, `${config.appUrl}/confirm#token=${token}`)) ? 'sent' : 'failed';
}

/** Uses the link up, and the account's other links with it. Null: it is unknown, used, run out, or for an older address. */
export async function confirmEmail(db: Db, token: string): Promise<string | null> {
  return db.transaction(async (tx) => {
    const [row] = await tx.query(
      `DELETE FROM email_confirmations c USING users u
       WHERE c.token_hash = $1 AND c.expires_at > now() AND u.id = c.user_id AND u.email = c.email
       RETURNING c.user_id`,
      [sha256(token)],
    );
    if (!row) return null;
    await markConfirmed(tx, row.user_id);
    await tx.query('DELETE FROM email_confirmations WHERE user_id = $1', [row.user_id]);
    return row.user_id as string;
  });
}
