/** The assistant's free messages for guests. */
import { createHash, createHmac } from 'node:crypto';
import request from 'supertest';
import { afterEach, describe, expect, it } from 'vitest';
import type { AgentProvider } from '../server/agents/provider';
import { SALES, setup, signUp } from './helpers';

const AGENTS = { url: 'https://agents.test', client: 'vizpilot', appKey: 'a'.repeat(40), passKey: 'p'.repeat(40) };
const CHART = { datasetId: 'ds-sales', name: 'Mine', chartType: 'bar', head: 0, steps: [], exampleId: null, chat: [] };

let t: Awaited<ReturnType<typeof setup>>;
afterEach(() => t.db.close());

const send = (message: string, { chart = CHART as object, file, ip = '203.0.113.7' }: { chart?: object; file?: string; ip?: string } = {}) => {
  const req = request(t.app).post('/api/guest/chat').set('X-Requested-With', 'vizpilot').set('X-Forwarded-For', ip)
    .field('message', message).field('chart', JSON.stringify(chart));
  return file ? req.attach('file', Buffer.from(file), 'mine.csv') : req;
};
const left = async (ip = '203.0.113.7') => (await request(t.app).get('/api/guest/chat').set('X-Forwarded-For', ip)).body.remaining;
const stored = () => t.db.query(
  `SELECT (SELECT count(*) FROM users) AS users, (SELECT count(*) FROM datasets) AS datasets, (SELECT count(*) FROM visualizations) AS vizs,
   (SELECT count(*) FROM chat_messages) AS messages, (SELECT count(*) FROM agent_turns) AS turns`,
);

describe('a guest’s free messages', () => {
  it('are two for each address, over any chart, and leave nothing behind', async () => {
    t = await setup();
    const before = await stored();
    expect(await left()).toBe(2);
    const first = await send('group by product');
    expect(first.status).toBe(200);
    expect(first.body).toMatchObject({ remaining: 1, visualization: { head: 1, state: { chartType: 'grouped_bar' } } });
    expect(first.body.visualization.chat.map((m: { role: string }) => m.role)).toEqual(['user', 'assistant']);
    // Another chart, of an upload.
    const second = await send('group by product', { file: SALES, chart: { ...CHART, datasetId: 'local-1' } });
    expect(second.body).toMatchObject({ remaining: 0, visualization: { head: 1 } });
    const third = await send('top 3');
    expect(third.status).toBe(403);
    expect(third.body.error.code).toBe('guest_limit');
    // Writing a different address in front changes nothing: only the proxy's own entry counts.
    expect((await send('top 3', { ip: '198.51.100.1, 203.0.113.7' })).status).toBe(403);
    expect(await left('198.51.100.1')).toBe(2);
    expect(await stored()).toEqual(before);
    const [row] = await t.db.query('SELECT address FROM guest_chats');
    expect(row!.address).not.toContain('203.0.113.7');
  });

  it('can’t be had all at once, and a chart that can’t be drawn uses none', async () => {
    t = await setup();
    expect((await send('hello', { chart: { ...CHART, datasetId: 'nope' } })).status).toBe(404);
    expect((await send('  ')).status).toBe(400);
    expect(await left()).toBe(2);
    const statuses = (await Promise.all([send('top 1'), send('top 2'), send('top 3')])).map((r) => r.status).sort();
    expect(statuses).toEqual([200, 200, 403]);
  });

  it('can’t draw an account’s data', async () => {
    t = await setup();
    const ann = await signUp(t.app, 'ann@example.com');
    const data = (await ann.upload('secret.csv', SALES)).body.dataset;
    expect((await send('what does this show?', { chart: { ...CHART, datasetId: data.id } })).status).toBe(404);
  });

  it('share one company at the agent service, whose tools work for them', async () => {
    let seen: { userId: string; orgId?: string } | null = null;
    let looked = 0;
    const agents: AgentProvider = {
      async reply({ userId, orgId }) {
        seen = { userId, orgId };
        const body = JSON.stringify({ arguments: {} });
        const b64 = (v: object) => Buffer.from(JSON.stringify(v)).toString('base64url');
        const now = Math.floor(Date.now() / 1000);
        const head = `${b64({ alg: 'HS256' })}.${b64({
          iss: 'agent-service', aud: 'vizpilot', iat: now, exp: now + 60, org: orgId, sub: userId, run: 'r', tool: 'look_at_chart',
          body_sha256: createHash('sha256').update(body).digest('hex'),
        })}`;
        const res = await request(t.app).post('/agent-tools/look_at_chart').set('Content-Type', 'application/json')
          .set('Authorization', `Bearer ${head}.${createHmac('sha256', AGENTS.passKey).update(head).digest('base64url')}`).send(body);
        looked = res.status;
        return 'Seen.';
      },
    };
    t = await setup({ config: { agents: AGENTS }, agents });
    expect((await send('hi')).status).toBe(200);
    expect(seen).toMatchObject({ orgId: 'guests', userId: expect.stringMatching(/^guest-/) });
    expect(looked).toBe(200);
  });
});
