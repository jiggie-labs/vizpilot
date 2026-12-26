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
import { lockUser, type Db, type Queryable } from '../db';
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

/**
 * The inbox an address reaches, as far as the limits on mail go: `+anything` is dropped, and at Gmail so are the dots. Only
 * for counting: these stay different accounts, and mail goes to the address as written.
 */
export function inbox(email: string): string {
  const at = email.lastIndexOf('@');
  let [local, domain] = [email.slice(0, at), email.slice(at + 1)];
  local = local.split('+')[0] || local;
  if (domain === 'gmail.com' || domain === 'googlemail.com') [local, domain] = [local.replaceAll('.', ''), 'gmail.com'];
  return `${local}@${domain}`;
}

const DAY = 24 * HOUR;

/** By kind of mail. So that the app can't be used to fill someone's inbox, or to use up what it may send. */
const LIMITS = {
  confirm: { network: [{ limit: 10, windowMs: HOUR }, { limit: 20, windowMs: DAY }], inbox: { limit: 6, windowMs: DAY } },
  reset: { network: [{ limit: 10, windowMs: DAY }], inbox: { limit: 3, windowMs: HOUR } },
};
/** An hour, for one address as written. */
const ADDRESS_AN_HOUR = 3;
/** Of those, how many go whatever other spellings of its inbox have had. */
const ALWAYS_AN_HOUR = 2;
/** The part of the day's mail that anything may use. The rest is for the reset an established account hasn't had today. */
const OPEN_PART = 2 / 3;

export interface Mail {
  kind: keyof typeof LIMITS;
  email: string;
  /** Who asked: their network address. */
  network: string;
  /** For a confirmation: the account. */
  accountId?: string;
  /** For a reset: the account is more than a day old. */
  established?: boolean;
}

/**
 * Counts one more mail against each limit on it, in turn, and stops at the first that is used up, so that a network which has
 * had its share doesn't go on using up an address's. `limited`: that mail's own. `capped`: everyone's total for the day.
 *
 * A stranger must not be able to keep an owner from their mail by writing the address another way (an account for
 * `name+x@` gets its own mail into the same inbox), nor by using up the day's total with accounts made for the purpose.
 */
export async function takeMail(db: Db, config: Config, mail: Mail): Promise<'ok' | 'limited' | 'capped'> {
  const counter = (name: string, windowMs: number) => {
    const store = new DbLimitStore(db, name, config.agents?.passKey ?? 'vizpilot');
    store.init({ windowMs } as Parameters<DbLimitStore['init']>[0]);
    return store;
  };
  const count = async (name: string, key: string, windowMs: number) => (await counter(name, windowMs).increment(key)).totalHits;
  const { kind, email, network } = mail;
  const limits = LIMITS[kind];

  for (const { limit, windowMs } of limits.network) {
    if ((await count(`${kind}-network-${windowMs}`, network, windowMs)) > limit) return 'limited';
  }
  if (mail.accountId && (await count('confirm-account', mail.accountId, HOUR)) > 3) return 'limited';
  // The address as written has its own count, which outlasts deleting the account and signing up again.
  const exact = await count(`${kind}-address`, email, HOUR);
  if (exact > ADDRESS_AN_HOUR) return 'limited';
  const spellings = await count(`${kind}-inbox`, inbox(email), limits.inbox.windowMs);
  if (exact > ALWAYS_AN_HOUR && spellings > limits.inbox.limit) return 'limited';

  // Accounts made today can't touch what is held back, however many there are.
  const held = Boolean(mail.established) && (await count('reset-first', email, DAY)) === 1;
  const limit = held ? config.mailPerDay : Math.floor(config.mailPerDay * OPEN_PART);
  const day = counter('mail-day', DAY);
  const { totalHits, resetTime } = await day.increment('all');
  if (totalHits <= limit) return 'ok';
  // Not sent, so not counted: what is refused must not use up what is held back.
  await day.decrement('all');
  console.warn(
    `The daily limit on email is reached (${limit} of MAIL_PER_DAY=${config.mailPerDay}): an email was not sent. It starts again at ${resetTime?.toISOString()}.`,
  );
  return 'capped';
}

/**
 * Mails a new link to the account's address. Earlier links stay good until they run out, or one is used.
 * `network` is who asked.
 */
export async function sendConfirmation(
  db: Db, config: Config, user: { id: string; email: string }, network: string,
): Promise<'sent' | 'limited' | 'capped' | 'failed'> {
  const allowed = await takeMail(db, config, { kind: 'confirm', email: user.email, network, accountId: user.id });
  if (allowed !== 'ok') return allowed;
  const token = newToken();
  await db.query('DELETE FROM email_confirmations WHERE expires_at < now()');
  await db.query('INSERT INTO email_confirmations (token_hash, user_id, email, expires_at) VALUES ($1,$2,$3,$4)', [
    sha256(token), user.id, user.email, new Date(Date.now() + LINK_MS),
  ]);
  // After the #, which browsers don't send to servers, so the token stays out of request logs.
  return (await sendConfirmLink(config, user.email, `${config.appUrl}/confirm#token=${token}`)) ? 'sent' : 'failed';
}

/** A live link: whose it is. Takes nothing and changes nothing. */
export async function findLink(q: Queryable, token: string): Promise<{ userId: string; email: string; passwordHash: string | null } | null> {
  const [row] = await q.query(
    `SELECT u.id, u.email, u.password_hash FROM email_confirmations c JOIN users u ON u.id = c.user_id AND u.email = c.email
     WHERE c.token_hash = $1 AND c.expires_at > now()`,
    [sha256(token)],
  );
  return row ? { userId: row.id, email: row.email, passwordHash: row.password_hash } : null;
}

/**
 * Uses the link up, and the account's other links with it. `passwordHash`, when given, is what the person's password was
 * checked against, and must still be the account's. False: it isn't, or the link is no longer good.
 */
export async function confirmEmail(db: Db, userId: string, token: string, passwordHash?: string): Promise<boolean> {
  return db.transaction(async (tx) => {
    // The account before anything that hangs off it, as resetting and deleting do: otherwise two could wait for each other.
    // No test catches the loss of this lock: the tests run on PGlite, which has one connection, so nothing overlaps. Try
    // two links of one account at once on a real Postgres (without it, one of the two requests often fails with 40P01).
    await lockUser(tx, userId);
    if (passwordHash !== undefined && !(await tx.query('SELECT 1 AS ok FROM users WHERE id = $1 AND password_hash = $2', [userId, passwordHash])).length) {
      return false;
    }
    const [row] = await tx.query(
      `DELETE FROM email_confirmations c USING users u
       WHERE c.token_hash = $1 AND c.user_id = $2 AND c.expires_at > now() AND u.id = c.user_id AND u.email = c.email
       RETURNING c.user_id`,
      [sha256(token), userId],
    );
    if (!row) return false;
    await markConfirmed(tx, userId);
    await tx.query('DELETE FROM email_confirmations WHERE user_id = $1', [userId]);
    return true;
  });
}
