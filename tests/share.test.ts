/** The day's share of the assistant: by account, by address, and for new accounts together. */
import { readFileSync } from 'node:fs';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AgentProvider } from '../server/agents/provider';
import { shareLimits, type ShareLimits } from '../server/agents/share';
import { newViz, setup, signUp, type Client } from './helpers';

const LIMITS: ShareLimits = { messageUsd: 0.002, hold: 1, newDays: 7, account: 6, newAccount: 2, newAtAddress: 3, atAddress: 8, allNew: 5 };

let t: Awaited<ReturnType<typeof setup>>;
afterEach(async () => {
  vi.useRealTimers();
  await t?.db.close();
});

/** A paid assistant that isn't one. `asked` counts what would have cost money. */
function fake(cost: { usd: number; failed: boolean } | null = { usd: 0.001, failed: false }, wait?: Promise<void>) {
  const provider = {
    asked: 0,
    async reply(input: Parameters<AgentProvider['reply']>[0]) {
      provider.asked++;
      await wait;
      if (cost) input.cost?.(cost);
      if (cost?.failed) throw new Error('down');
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
    expect(reply).toContain('Today\'s share of the full assistant is used up, so the built-in assistant answered.');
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
    await start({ account: 6 }, fake({ usd: 0.0059, failed: false }));
    expect(await full(await account({ established: true }), 4)).toBe(2);
    await t.db.close();

    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const down = await start({}, fake({ usd: 0, failed: true }));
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
    // Elsewhere, the last one has its own.
    expect(await full(users[2]!, 1, '198.51.100.9')).toBe(1);
  });

  it('that are new, from many addresses, leave the rest of the day to the established', async () => {
    await start();
    const got = [];
    for (let i = 0; i < 4; i++) got.push(await full(await account(), 2, `198.51.100.${i}`));
    expect(got).toEqual([2, 2, 1, 0]);
    expect(await full(await account({ established: true }), 3, '198.51.100.3')).toBe(3);
  });

  it('that are established are held by their address too, with room for an office', async () => {
    await start();
    const got = [await full(await account({ established: true }), 6), await full(await account({ established: true }), 6)];
    expect(got).toEqual([6, 2]);
  });

  it('asking at the same moment can’t pass the share, and the rest are told it is busy', async () => {
    let open!: () => void;
    const gate = new Promise<void>((resolve) => (open = resolve));
    // Each may cost up to 3 messages, so of 3 new messages at one address, one is held at a time.
    const agents = await start({ hold: 3 }, fake({ usd: 0.001, failed: false }, gate));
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
    const rows = await t.db.query('SELECT held FROM assistant_use');
    expect(rows.every((r) => r.held === 0)).toBe(true);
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
