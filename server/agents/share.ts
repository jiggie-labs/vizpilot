/**
 * Each day's share of the assistant, so that a few new accounts, or many from one address, can't use up what there is for everyone.
 * The agent service limits dollars, per day and per account. This limits messages, before it is asked, by account, by network
 * address, and for all new accounts together. All the numbers are here. Guests are not counted: they have their own limit.
 *
 * A message counts as one, or as more when the service says it cost more than `messageUsd`, so that costly messages can't
 * get past the numbers. While a message is being answered, the most it may cost is held against each count.
 */
import { createHmac } from 'node:crypto';
import type { Db, Queryable } from '../db';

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

/**
 * From the dollar limits the agent service has, under the names it has them. Without them, staging's, the smallest.
 * Each number can be set by itself. Prod: 25 new, 125 established. Staging: 10 new, 50 established.
 */
export function shareLimits(env: NodeJS.ProcessEnv): ShareLimits {
  const number = (name: string, fallback: number) => (Number(env[name]) > 0 ? Number(env[name]) : fallback);
  const count = (name: string, fallback: number) => Math.max(1, Math.floor(number(name, fallback)));
  const messageUsd = number('ASSISTANT_USD_PER_MESSAGE', 0.002);
  // Rounded first: 0.3 / 0.1 is a little under 3.
  const messages = (usd: number) => Math.floor(Math.round((usd / messageUsd) * 1000) / 1000);
  const day = messages(number('AGENTS_USD_PER_DAY', 0.1));
  // An established account may have all that the service gives one account.
  const account = count('ASSISTANT_MESSAGES_ACCOUNT', Math.min(day, messages(number('AGENTS_USD_PER_DAY_PER_COMPANY', 0.1))));
  const newAccount = count('ASSISTANT_MESSAGES_NEW_ACCOUNT', account / 5);
  const twoFifths = Math.floor((day * 2) / 5);
  return {
    messageUsd,
    hold: Math.max(1, Math.ceil(messages(number('AGENTS_USD_PER_RUN', 0.02)))),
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
 * Whether an account still has the smaller share. Addresses are not checked yet (issue #3): when they are, a verified
 * account should not count as new here.
 */
const isNew = (createdAt: Date, limits: ShareLimits) => Date.now() - createdAt.getTime() < limits.newDays * 24 * 60 * 60_000;

/** The agent service's day is UTC's. */
const today = () => new Date().toISOString().slice(0, 10);

export interface Share {
  /** Call when the answer is in, with what the service said it cost. `failed`: it gave no answer. */
  settle(cost?: { usd: number; failed: boolean }): Promise<void>;
}
/** `used`: today's share is gone. `busy`: what is left is held by messages being answered now. */
export interface Refusal {
  why: 'used' | 'busy';
  newAccount: boolean;
}

class Full extends Error {}

/** Takes a place for one message in every count that applies, or in none. */
export async function takeShare(db: Db, secret: string, limits: ShareLimits, userId: string, address: string): Promise<Share | Refusal> {
  const [user] = await db.query('SELECT created_at FROM users WHERE id = $1', [userId]);
  const fresh = isNew(new Date(user!.created_at), limits);
  // Neither addresses nor account ids are kept.
  const hash = (text: string) => createHmac('sha256', secret).update(`share:${text}`).digest('base64url');
  // Always in this order, so that two messages can't each wait for the other.
  const counts: [key: string, limit: number][] = [
    [`account:${hash(userId)}`, fresh ? limits.newAccount : limits.account],
    [`address:${hash(address)}`, limits.atAddress],
    ...(fresh ? [[`new-address:${hash(address)}`, limits.newAtAddress], ['new', limits.allNew]] as [string, number][] : []),
  ];
  const day = today();
  await db.query('DELETE FROM assistant_use WHERE day < $1', [day]);
  try {
    await db.transaction(async (tx) => {
      for (const [key, limit] of counts) {
        // One statement, so that messages sent together are all counted.
        const taken = await tx.query(
          `INSERT INTO assistant_use AS a (day, key, used, held) VALUES ($1,$2,0,$3)
           ON CONFLICT (day, key) DO UPDATE SET held = a.held + $3 WHERE a.used + a.held < $4 RETURNING key`,
          [day, key, limits.hold, limit],
        );
        if (!taken.length) throw new Full();
      }
    });
  } catch (error) {
    if (!(error instanceof Full)) throw error;
    return { why: (await spent(db, day, counts)) ? 'used' : 'busy', newAccount: fresh };
  }
  return {
    async settle(cost) {
      // Nothing for a run that failed before it cost anything. One when the cost isn't known.
      const messages = cost && cost.failed && !cost.usd ? 0 : Math.max(1, Math.ceil((cost?.usd ?? 0) / limits.messageUsd - 0.001));
      await db.transaction(async (tx) => {
        for (const [key] of counts) {
          await tx.query('UPDATE assistant_use SET held = greatest(held - $3, 0), used = used + $4 WHERE day = $1 AND key = $2', [day, key, limits.hold, messages]);
        }
      });
    },
  };
}

async function spent(q: Queryable, day: string, counts: [string, number][]): Promise<boolean> {
  for (const [key, limit] of counts) {
    const [row] = await q.query('SELECT used FROM assistant_use WHERE day = $1 AND key = $2', [day, key]);
    if (Number(row?.used ?? 0) >= limit) return true;
  }
  return false;
}

const BUILT_IN = 'the built-in assistant answered. It can still do simple things, such as "group by", "sort by value" or "top 10".';

/** What the person is told, after the built-in assistant's answer. */
export function shareNote({ why, newAccount }: Refusal): string {
  if (why === 'busy') return `The full assistant is busy with other messages just now, so ${BUILT_IN} Try again in a minute.`;
  const hours = Math.ceil((Date.parse(today()) + 24 * 60 * 60_000 - Date.now()) / (60 * 60_000));
  const smaller = newAccount ? ' New accounts have a smaller share at first.' : '';
  return `Today's share of the full assistant is used up, so ${BUILT_IN}${smaller} The share resets at 00:00 UTC, in ${hours === 1 ? 'under an hour' : `about ${hours} hours`}.`;
}
