/**
 * Each day's share of the assistant, so that a few new accounts, or many from one address, can't use up what there is for everyone.
 * The agent service limits dollars, per day and per account. This limits messages, before it is asked, by account, by network
 * address, and for all new accounts together. All the numbers are here. Guests are not counted: they have their own limit.
 *
 * A message counts as one, or as more when the service says it cost more than `messageUsd`, so that costly messages can't
 * get past the numbers. While a message is being answered, the most it may cost is held against each count. Each hold is a
 * row with the time it started, so that one left by a server that stopped, or by a write that failed, soon stops counting.
 */
import { createHmac, randomUUID } from 'node:crypto';
import type { Db } from '../db';

export interface ShareLimits {
  /** What a message is counted as costing: the upper of the estimates, $0.0003 to $0.002. */
  messageUsd: number;
  /** The most one message may cost, in messages. */
  hold: number;
  /** An account is new for this long. */
  newDays: number;
  /** Messages a day, for one account. */
  account: number;
  newAccount: number;
  /** For one network address: its new accounts together, and all its accounts together. */
  newAtAddress: number;
  atAddress: number;
  /** For all new accounts together. The rest of the day's budget is left for the others. */
  allNew: number;
}

/** Far above any real setting, and small enough for the database's counts. */
const MOST = 1_000_000;

/**
 * From the dollar limits the agent service has, under the names it has them. Without them, staging's, the smallest.
 * Each number can be set by itself. Prod: 25 new, 125 established. Staging: 10 new, 50 established.
 */
export function shareLimits(env: NodeJS.ProcessEnv): ShareLimits {
  const number = (name: string, fallback: number) => {
    const value = Number(env[name]);
    return Number.isFinite(value) && value > 0 ? Math.min(value, MOST) : fallback;
  };
  const clamp = (value: number) => Math.min(MOST, Math.max(1, Math.floor(value)));
  const count = (name: string, fallback: number) => clamp(number(name, fallback));
  const messageUsd = Math.max(number('ASSISTANT_USD_PER_MESSAGE', 0.002), 0.000001);
  // Rounded first: 0.3 / 0.1 is a little under 3.
  const messages = (usd: number) => Math.floor(Math.round((usd / messageUsd) * 1000) / 1000);
  const day = messages(number('AGENTS_USD_PER_DAY', 0.1));
  // An established account may have all that the service gives one account.
  const account = count('ASSISTANT_MESSAGES_ACCOUNT', Math.min(day, messages(number('AGENTS_USD_PER_DAY_PER_COMPANY', 0.1))));
  const newAccount = count('ASSISTANT_MESSAGES_NEW_ACCOUNT', account / 5);
  const twoFifths = Math.floor((day * 2) / 5);
  return {
    messageUsd,
    hold: clamp(Math.ceil(messages(number('AGENTS_USD_PER_RUN', 0.02)))),
    newDays: number('ASSISTANT_NEW_ACCOUNT_DAYS', 7),
    account,
    newAccount,
    // Room for an office or a class, without one address having the day.
    newAtAddress: count('ASSISTANT_MESSAGES_NEW_AT_ADDRESS', newAccount * 2),
    atAddress: count('ASSISTANT_MESSAGES_AT_ADDRESS', Math.max(account, twoFifths)),
    allNew: count('ASSISTANT_MESSAGES_ALL_NEW', twoFifths),
  };
}

/**
 * Whether an account still has the smaller share. A confirmed address doesn't end it sooner: a throwaway one can be
 * confirmed too, so it would let new accounts take the day's budget.
 */
const isNew = (createdAt: Date, limits: ShareLimits) => Date.now() - createdAt.getTime() < limits.newDays * 24 * 60 * 60_000;

/** The agent service's day is UTC's. */
const today = () => new Date().toISOString().slice(0, 10);

/**
 * How long a hold counts. No answer takes this long: the service is asked at most twice, 75 seconds each, then told to
 * stop, 5 seconds (service.ts). A test holds the two together.
 */
export const HOLD_SECONDS = 180;
/** Holds that no longer count are kept this long, then cleared out. */
const KEEP_HOLDS = '1 hour';
/** Before each new try at writing a count down. */
const RETRY_MS = [100, 500];

/** What one message cost. `started` is false when certainly no run started, or it ended without costing anything. */
export interface Spent {
  usd: number;
  started: boolean;
  /** The cost can't be learned any more, so the most a message may cost is counted. */
  lost?: boolean;
}

export interface Share {
  /** Call when the answer is in. Without `spent`, nothing is known, and it counts one. */
  settle(spent?: Spent): Promise<void>;
}

type Which = 'account' | 'address' | 'newAtAddress' | 'allNew';
/** `used`: today's share is gone. `busy`: what is left is held by messages being answered now. */
export type Refusal = { why: 'used'; which: Which; newAccount: boolean } | { why: 'busy' };

class Full extends Error {
  constructor(readonly refusal: Refusal) {
    super('no share left');
  }
}

/** Takes a place for one message in every count that applies, or in none. */
export async function takeShare(db: Db, secret: string, limits: ShareLimits, userId: string, address: string): Promise<Share | Refusal> {
  const [user] = await db.query('SELECT created_at FROM users WHERE id = $1', [userId]);
  const fresh = isNew(new Date(user!.created_at), limits);
  // Neither addresses nor account ids are kept.
  const hash = (text: string) => createHmac('sha256', secret).update(`share:${text}`).digest('base64url');
  // Always in this order, so that two messages can't each wait for the other.
  const counts: { which: Which; key: string; limit: number }[] = [
    { which: 'account', key: `account:${hash(userId)}`, limit: fresh ? limits.newAccount : limits.account },
    { which: 'address', key: `address:${hash(address)}`, limit: limits.atAddress },
  ];
  if (fresh) {
    counts.push({ which: 'newAtAddress', key: `new-address:${hash(address)}`, limit: limits.newAtAddress });
    counts.push({ which: 'allNew', key: 'new', limit: limits.allNew });
  }
  const day = today();
  await cleanUp(db, day);
  const id = randomUUID();
  try {
    await db.transaction(async (tx) => {
      let used: Which | undefined;
      let busy = false;
      for (const { which, key, limit } of counts) {
        // Locks the count until the end, so that messages sent together take their turns.
        const [count] = await tx.query(
          `INSERT INTO assistant_use AS a (day, key, used) VALUES ($1,$2,0)
           ON CONFLICT (day, key) DO UPDATE SET used = a.used RETURNING used`,
          [day, key],
        );
        // A statement of its own, after the lock: it sees the holds of whoever had the lock before.
        const [holds] = await tx.query(
          `SELECT coalesce(sum(units), 0) AS held FROM assistant_holds
           WHERE day = $1 AND key = $2 AND started_at > now() - $3::int * interval '1 second'`,
          [day, key, HOLD_SECONDS],
        );
        // The first that ran out is named: the person's own, if that is one.
        if (count!.used >= limit) used ??= which;
        else if (count!.used + Number(holds!.held) >= limit) busy = true;
      }
      if (used) throw new Full({ why: 'used', which: used, newAccount: fresh });
      if (busy) throw new Full({ why: 'busy' });
      for (const { key } of counts) {
        await tx.query('INSERT INTO assistant_holds (id, day, key, units) VALUES ($1,$2,$3,$4)', [id, day, key, limits.hold]);
      }
    });
  } catch (error) {
    if (error instanceof Full) return error.refusal;
    throw error;
  }
  return {
    async settle(spent) {
      const cost = spent ?? { usd: 0, started: true };
      const measured = cost.usd > 0 || cost.started ? Math.min(MOST, Math.max(1, Math.ceil(cost.usd / limits.messageUsd - 0.001))) : 0;
      const messages = cost.lost ? limits.hold : measured;
      const write = () => db.transaction(async (tx) => {
        // No hold left: an earlier try was written after all. So a message is never counted twice.
        const mine = await tx.query('DELETE FROM assistant_holds WHERE id = $1 RETURNING key', [id]);
        if (!mine.length) return;
        for (const { key } of counts) await tx.query('UPDATE assistant_use SET used = used + $3 WHERE day = $1 AND key = $2', [day, key, messages]);
      });
      for (let attempt = 0; ; attempt++) {
        try {
          return await write();
        } catch (error) {
          if (attempt >= RETRY_MS.length) throw error;
          await new Promise((resolve) => setTimeout(resolve, RETRY_MS[attempt]));
        }
      }
    },
  };
}

/** Never fails a message: just after midnight it can meet a count of yesterday's still being written, and lose. */
async function cleanUp(db: Db, day: string): Promise<void> {
  try {
    await db.query('DELETE FROM assistant_use WHERE day < $1', [day]);
    await db.query(`DELETE FROM assistant_holds WHERE started_at < now() - interval '${KEEP_HOLDS}'`);
  } catch (error) {
    console.warn(`Old counts could not be cleared out: ${error instanceof Error ? error.name : 'error'}`);
  }
}

const BUILT_IN = 'the built-in assistant answered. It can still do simple things, such as "group by", "sort by value" or "top 10".';

const RAN_OUT: Record<Which, string> = {
  account: 'Your account\'s share of the full assistant for today is used up',
  address: 'Today\'s share of the full assistant for your network connection is used up',
  newAtAddress: 'Today\'s share of the full assistant for new accounts on your network connection is used up',
  allNew: 'Today\'s share of the full assistant for new accounts is used up',
};

/** What the person is told, after the built-in assistant's answer. Nothing about anyone else, and no numbers. */
export function shareNote(refusal: Refusal): string {
  if (refusal.why === 'busy') return `The full assistant is busy with other messages just now, so ${BUILT_IN} Try again in a few minutes.`;
  const hours = Math.ceil((Date.parse(today()) + 24 * 60 * 60_000 - Date.now()) / (60 * 60_000));
  const smaller = refusal.which === 'account' && refusal.newAccount ? ' New accounts have a smaller share at first.' : '';
  return `${RAN_OUT[refusal.which]}, so ${BUILT_IN}${smaller} It resets at 00:00 UTC, in ${hours === 1 ? 'under an hour' : `about ${hours} hours`}.`;
}
