/** The day's share of the assistant: by account, by address, and for new accounts together. */
import { readFileSync } from 'node:fs';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AgentProvider } from '../server/agents/provider';
import { AgentServiceProvider, START_SECONDS, STOP_SECONDS, WAIT_SECONDS } from '../server/agents/service';
import { HOLD_SECONDS, shareLimits, takeShare, type ShareLimits, type Spent } from '../server/agents/share';
import { createApp } from '../server/app';
import { newViz, setup, signUp, type Client } from './helpers';

const LIMITS: ShareLimits = { messageUsd: 0.002, hold: 1, newDays: 7, account: 6, newAccount: 2, newAtAddress: 3, atAddress: 8, allNew: 5 };

let t: Awaited<ReturnType<typeof setup>>;
afterEach(async () => {
  vi.useRealTimers();
  await t?.db.close();
  t = undefined!;
});

/** A paid assistant that isn't one. `asked` counts what would have cost money. */
function fake(cost: Spent | null = { usd: 0.001, started: true }, wait?: Promise<void>) {
  const provider = {
    asked: 0,
    async reply(input: Parameters<AgentProvider['reply']>[0]) {
      provider.asked++;
      await wait;
      if (cost) input.cost?.(cost);
      if (cost && !cost.started) throw new Error('down');
      return 'From the full assistant.';
    },
  };
  return provider;
}

async function start(limits: Partial<ShareLimits> = {}, agents = fake()) {
  t = await setup({ config: { share: { ...LIMITS, ...limits } }, agents });
  return agents;
}

let people = 0;
const account = async ({ established = false } = {}) => {
  const user = await signUp(t.app, `p${++people}@example.com`);
  if (established) await t.db.query(`UPDATE users SET created_at = now() - interval '8 days' WHERE id = $1`, [user.id]);
  return { ...user, viz: await newViz(user) };
};
type Person = Client & { viz: { id: string; rev: number } };

async function say(user: Person, message = 'hello', ip = '203.0.113.7'): Promise<string> {
  const current = (await user.get(`/api/visualizations/${user.viz.id}`)).body.visualization;
  const res = await request(t.app).post(`/api/visualizations/${user.viz.id}/chat`).set('X-Requested-With', 'vizpilot')
    .set('Cookie', user.cookie).set('X-Forwarded-For', ip).send({ rev: current.rev, message });
  expect(res.status).toBe(200);
  return res.body.reply.content;
}
const FULL = 'From the full assistant.';
/** How many of `n` messages the full assistant answered. */
async function full(user: Person, n: number, ip?: string) {
  let count = 0;
  for (let i = 0; i < n; i++) if ((await say(user, 'hello', ip)) === FULL) count++;
  return count;
}

describe('the numbers', () => {
  it('come from the dollar limits in deploy.yml, for both places', () => {
    const yml = readFileSync(new URL('../.github/workflows/deploy.yml', import.meta.url), 'utf8');
    const of = (name: string) => [...yml.matchAll(new RegExp(`^ +${name}=([\\d.]+)$`, 'gm'))].map((m) => m[1]!);
    const [days, users] = [of('USD_PER_DAY'), of('USD_PER_DAY_PER_USER')];
    const [staging, prod] = [0, 1].map((i) => shareLimits({ AGENTS_USD_PER_DAY: days[i], AGENTS_USD_PER_DAY_PER_COMPANY: users[i] }));
    expect(prod).toMatchObject({ account: 125, newAccount: 25, newAtAddress: 50, atAddress: 150, allNew: 150, hold: 10, newDays: 7 });
    expect(staging).toMatchObject({ account: 50, newAccount: 10, newAtAddress: 20, atAddress: 50, allNew: 20 });
    // The app is told them.
    expect(yml).toContain('AGENTS_USD_PER_DAY: $day, AGENTS_USD_PER_DAY_PER_COMPANY: $user}');
  });

  it('are staging’s when nothing is set, and each can be set', () => {
    expect(shareLimits({})).toEqual(shareLimits({ AGENTS_USD_PER_DAY: '0.10', AGENTS_USD_PER_DAY_PER_COMPANY: '0.10' }));
    expect(shareLimits({ AGENTS_USD_PER_DAY: 'lots', ASSISTANT_MESSAGES_NEW_ACCOUNT: '3' })).toMatchObject({ account: 50, newAccount: 3 });
  });
});

describe('one account', () => {
  it('has its share, then the built-in assistant, which says so and still works', async () => {
    const agents = await start();
    const ann = await account();
    expect(await full(ann, 2)).toBe(2);
    const reply = await say(ann, 'group by product');
    expect(reply).toMatch(/^Grouped by product\./);
    expect(reply).toContain('Your account\'s share of the full assistant for today is used up, so the built-in assistant answered.');
    expect(reply).toContain('New accounts have a smaller share at first.');
    expect(reply).toMatch(/resets at 00:00 UTC, in (under an hour|about \d+ hours)\./);
    expect(agents.asked).toBe(2);
    expect((await ann.get(`/api/visualizations/${ann.viz.id}`)).body.visualization.stepCount).toBe(2);
    // Another network doesn't help.
    expect(await full(ann, 1, '198.51.100.9')).toBe(0);
  });

  it('has more once it is no longer new', async () => {
    await start();
    const ann = await account({ established: true });
    expect(await full(ann, 8)).toBe(6);
    expect(await say(ann)).not.toContain('New accounts');
  });

  it('counts a costly message as several, and a run that cost nothing and failed as none', async () => {
    await start({ account: 6 }, fake({ usd: 0.0059, started: true }));
    expect(await full(await account({ established: true }), 4)).toBe(2);
    await t.db.close();

    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const down = await start({}, fake({ usd: 0, started: false }));
    const bob = await account();
    for (let i = 0; i < 4; i++) expect(await say(bob)).not.toContain('used up');
    expect(down.asked).toBe(4);
    warn.mockRestore();
  });

  it('counts one when the cost is not known', async () => {
    await start({}, fake(null));
    expect(await full(await account(), 3)).toBe(2);
  });
});

describe('many accounts', () => {
  it('from one address share what new accounts there may have', async () => {
    const agents = await start();
    const users = [await account(), await account(), await account()];
    expect([await full(users[0]!, 2), await full(users[1]!, 2), await full(users[2]!, 2)]).toEqual([2, 1, 0]);
    expect(agents.asked).toBe(3);
    const reply = await say(users[2]!);
    expect(reply).toContain('for new accounts on your network connection is used up');
    expect(reply).not.toContain('smaller share');
    // Elsewhere, the last one has its own.
    expect(await full(users[2]!, 1, '198.51.100.9')).toBe(1);
  });

  it('that are new, from many addresses, leave the rest of the day to the established', async () => {
    await start();
    const got = [];
    for (let i = 0; i < 4; i++) got.push(await full(await account(), 2, `198.51.100.${i}`));
    expect(got).toEqual([2, 2, 1, 0]);
    const reply = await say(await account(), 'hello', '198.51.100.77');
    expect(reply).toContain('share of the full assistant for new accounts is used up');
    expect(reply).not.toContain('smaller share');
    expect(await full(await account({ established: true }), 3, '198.51.100.3')).toBe(3);
  });

  it('that are established are held by their address too, with room for an office', async () => {
    await start();
    const got = [await full(await account({ established: true }), 6), await full(await account({ established: true }), 6)];
    expect(got).toEqual([6, 2]);
    expect(await say(await account({ established: true }))).toContain('for your network connection is used up');
  });

  it('asking at the same moment can’t pass the share, and the rest are told it is busy', async () => {
    let open!: () => void;
    const gate = new Promise<void>((resolve) => (open = resolve));
    // Each may cost up to 3 messages, so of 3 new messages at one address, one is held at a time.
    const agents = await start({ hold: 3 }, fake({ usd: 0.001, started: true }, gate));
    const users: Person[] = [];
    for (let i = 0; i < 6; i++) users.push(await account());
    const answered: string[] = [];
    const all = users.map((u) => say(u).then((reply) => answered.push(reply)));
    await vi.waitFor(() => expect(answered).toHaveLength(5), { timeout: 10_000 });
    expect(agents.asked).toBe(1);
    for (const reply of answered) expect(reply).toContain('busy with other messages');
    open();
    await Promise.all(all);
    // Settled at what they cost: 1 of the address's 3 is used.
    expect(await full(users[1]!, 1)).toBe(1);
    expect(await full(users[2]!, 1)).toBe(1);
    expect(await say(users[3]!)).toContain('used up');
    expect(await t.db.query('SELECT * FROM assistant_holds')).toEqual([]);
  });
});

describe('the counts', () => {
  it('start again at midnight UTC, and the old ones are cleared out', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2030-01-01T23:30:00Z'));
    await start();
    const ann = await account();
    await t.db.query(`UPDATE users SET created_at = '2030-01-01T00:00:00Z' WHERE id = $1`, [ann.id]);
    await t.db.query(`UPDATE sessions SET expires_at = '2030-02-01T00:00:00Z'`);
    expect(await full(ann, 3)).toBe(2);
    expect(await say(ann)).toContain('in under an hour');
    vi.setSystemTime(new Date('2030-01-02T00:00:05Z'));
    expect(await full(ann, 3)).toBe(2);
    expect(await say(ann)).toContain('in about 24 hours');
    expect((await t.db.query('SELECT DISTINCT day FROM assistant_use')).map((r) => r.day)).toEqual(['2030-01-02']);
  });

  it('hold no address or account number, and guests are not in them', async () => {
    await start();
    const ann = await account();
    await say(ann);
    const before = await t.db.query('SELECT * FROM assistant_use ORDER BY key');
    expect(before).toHaveLength(4);
    expect(JSON.stringify(before)).not.toContain('203.0.113.7');
    expect(JSON.stringify(before)).not.toContain(ann.id);
    const chart = { datasetId: 'ds-sales', name: 'Mine', chartType: 'bar', head: 0, steps: [], exampleId: null, chat: [] };
    const guest = await request(t.app).post('/api/guest/chat').set('X-Requested-With', 'vizpilot').set('X-Forwarded-For', '203.0.113.7')
      .field('message', 'hello').field('chart', JSON.stringify(chart));
    expect(guest.status).toBe(200);
    expect(await t.db.query('SELECT * FROM assistant_use ORDER BY key')).toEqual(before);
  });
});

/** As a server that stopped would have left it: the time has passed, and nothing was cleared. */
const age = () => t.db.query(`UPDATE assistant_holds SET started_at = now() - interval '4 minutes'`)
  .then(() => t.db.query(`UPDATE agent_turns SET started_at = now() - interval '4 minutes'`));

describe('a hold', () => {
  it('lasts longer than any answer can take', () => {
    expect(HOLD_SECONDS).toBeGreaterThan(2 * (WAIT_SECONDS + START_SECONDS) + STOP_SECONDS + 10);
  });

  it('left by a server that stopped mid-answer stops counting, also after a restart', async () => {
    let open!: () => void;
    const agents = await start({ hold: 10 }, fake({ usd: 0.001, started: true }, new Promise<void>((resolve) => (open = resolve))));
    const ann = await account();
    const lost = say(ann);
    await vi.waitFor(() => expect(agents.asked).toBe(1));
    const holds = await t.db.query('SELECT * FROM assistant_holds');
    expect(holds).toHaveLength(4);
    expect(JSON.stringify(holds)).not.toContain('203.0.113.7');
    expect(JSON.stringify(holds)).not.toContain(ann.id);

    // The server as it starts again, over the same database.
    const again = fake();
    const app = createApp({ db: t.db, config: t.config, agents: again });
    const before = t.app;
    t.app = app;
    const bob = await account();
    expect(await say(bob)).toContain('busy with other messages');
    await age();
    expect(await full(bob, 1)).toBe(1);
    expect(await full(ann, 3)).toBe(2);
    expect(again.asked).toBe(3);
    t.app = before;
    open();
    await lost;
  });

  it('is cleared out after an hour', async () => {
    await start();
    const ann = await account();
    await takeShare(t.db, 'k', t.config.share, ann.id, 'here');
    await t.db.query(`UPDATE assistant_holds SET started_at = now() - interval '2 hours'`);
    await say(ann);
    expect(await t.db.query('SELECT * FROM assistant_holds')).toEqual([]);
  });

  /** Makes writing a count down fail this many times. */
  function failing(times: number) {
    const transaction = t.db.transaction.bind(t.db);
    const left = { times };
    vi.spyOn(t.db, 'transaction').mockImplementation((fn) => transaction((tx) => fn({
      ...tx,
      query: (sql: string, params?: unknown[]) =>
        sql.startsWith('DELETE FROM assistant_holds WHERE id') && left.times-- > 0 ? Promise.reject(new Error('lost')) : tx.query(sql, params),
    })));
    return left;
  }
  const counted = async () => (await t.db.query('SELECT DISTINCT used FROM assistant_use')).map((r) => r.used);

  it('is written down on a later try, once', async () => {
    await start();
    const ann = await account();
    failing(2);
    expect(await say(ann)).toBe(FULL);
    expect(await counted()).toEqual([1]);
    expect(await t.db.query('SELECT * FROM assistant_holds')).toEqual([]);
  });

  it('whose count can never be written fails no message, and stops counting by itself', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await start({ hold: 10 });
    const ann = await account();
    const broken = failing(3);
    expect(await say(ann)).toBe(FULL);
    expect(broken.times).toBe(0);
    expect(await say(ann)).toContain('busy');
    await age();
    expect(await say(ann)).toBe(FULL);
    warn.mockRestore();
  });
});

it('clearing out old counts never fails a message', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  await start();
  const ann = await account();
  const query = t.db.query.bind(t.db);
  vi.spyOn(t.db, 'query').mockImplementation((sql, params) =>
    sql.startsWith('DELETE FROM assistant_use') ? Promise.reject(new Error('deadlock detected')) : query(sql, params));
  expect(await say(ann)).toBe(FULL);
  expect(warn).toHaveBeenCalled();
  warn.mockRestore();
});

it('settings too large for the database are clamped', async () => {
  const huge = shareLimits({
    AGENTS_USD_PER_DAY: '1e300', AGENTS_USD_PER_DAY_PER_COMPANY: 'Infinity', AGENTS_USD_PER_RUN: '1e300',
    ASSISTANT_USD_PER_MESSAGE: '1e-300', ASSISTANT_MESSAGES_NEW_ACCOUNT: '1e30', ASSISTANT_NEW_ACCOUNT_DAYS: 'Infinity',
  });
  for (const value of Object.values(huge)) {
    expect(value).toBeGreaterThan(0);
    expect(value).toBeLessThanOrEqual(1_000_000);
  }
  await start(huge, fake({ usd: 1e300, started: true }));
  const ann = await account();
  expect(await full(ann, 2)).toBe(1);
});

describe('when the service fails', () => {
  const AGENTS = { url: 'https://agents.test', client: 'vizpilot', appKey: 'a'.repeat(40), passKey: 'p'.repeat(40) };
  const run = (over: object) => () => Response.json({ id: 'f'.repeat(32), reason: null, outcome: null, answer: null, ...over });
  const failure = (code: string) => () => { throw new TypeError('fetch failed', { cause: { code } }); };
  const status = (code: number) => () => new Response('no', { status: code });

  it.each<[string, () => Response, number]>([
    ['too many in a minute', status(429), 0],
    ['a key it refuses', status(401), 0],
    ['no database', status(503), 0],
    ['no connection', failure('ECONNREFUSED'), 0],
    ['an unknown host', failure('ENOTFOUND'), 0],
    ['a run that failed for nothing', run({ status: 'failed', cost_usd: 0 }), 0],
    ['a run that failed after costing', run({ status: 'failed', cost_usd: 0.005 }), 3],
    ['a run still going that shows nothing yet', run({ status: 'running', cost_usd: 0 }), 1],
    ['a server error', status(500), 1],
    ['a gateway timeout', status(504), 1],
    ['a dropped connection', failure('UND_ERR_SOCKET'), 1],
    ['no answer in time', () => { throw new DOMException('late', 'TimeoutError'); }, 1],
  ])('%s counts as it should', async (_name, answer, messages) => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    t = await setup({ config: { share: LIMITS }, agents: new AgentServiceProvider(AGENTS, async () => answer()) });
    const ann = await account();
    await say(ann);
    expect((await t.db.query('SELECT DISTINCT used FROM assistant_use')).map((r) => r.used)).toEqual([messages]);
    warn.mockRestore();
  });

  it('counts a dropped first try even when the second is refused', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    let tries = 0;
    t = await setup({ config: { share: LIMITS }, agents: new AgentServiceProvider(AGENTS, async () => (tries++ ? status(503) : failure('ECONNRESET'))()) });
    await say(await account());
    expect((await t.db.query('SELECT DISTINCT used FROM assistant_use')).map((r) => r.used)).toEqual([1]);
    warn.mockRestore();
  });
});
