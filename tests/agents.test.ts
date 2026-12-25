import { createHash, createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { agentsFile, agentsJson } from '../agents/agents';
import { AgentServiceProvider, REFUSAL } from '../server/agents/service';
import { tools } from '../server/agents/tools';
import type { AgentProvider } from '../server/agents/provider';
import { newViz, setup, signUp, type Client } from './helpers';

const AGENTS = { url: 'https://agents.test', client: 'vizpilot', appKey: 'a'.repeat(40), passKey: 'p'.repeat(40) };

const b64 = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
function pass(user: string, tool: string, body: string, claims: object = {}, key = AGENTS.passKey) {
  const now = Math.floor(Date.now() / 1000);
  const head = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({
    iss: 'agent-service', aud: 'vizpilot', iat: now, exp: now + 60, org: user, sub: user, run: 'r'.repeat(32), tool,
    key: `k-${tool}-${body}`, body_sha256: createHash('sha256').update(body).digest('hex'), ...claims,
  })}`;
  return `Bearer ${head}.${createHmac('sha256', key).update(head).digest('base64url')}`;
}

let t: Awaited<ReturnType<typeof setup>>;
let ann: Client;
let viz: any;
beforeAll(async () => {
  t = await setup({ config: { agents: AGENTS }, agents: null });
  ann = await signUp(t.app, 'ann@example.com');
  viz = await newViz(ann);
  await t.db.query('INSERT INTO agent_turns (user_id, viz_id) VALUES ($1,$2)', [ann.id, viz.id]);
});
afterAll(() => t.db.close());

const call = (tool: string, args: object, header?: (body: string) => string) => {
  const body = JSON.stringify({ arguments: args });
  return request(t.app).post(`/agent-tools/${tool}`).set('Content-Type', 'application/json')
    .set('Authorization', header ? header(body) : pass(ann.id, tool, body)).send(body);
};

describe('the tool pass', () => {
  it('lets a good pass in', async () => {
    const res = await call('look_at_chart', {});
    expect(res.status).toBe(200);
    expect(res.body.history).toHaveLength(1);
    expect(res.body.dataset).toContain('region');
  });

  it.each([
    ['a wrong signature', (body: string) => pass(ann.id, 'look_at_chart', body, {}, 'x'.repeat(40))],
    ['another tool', (body: string) => pass(ann.id, 'change_chart', body)],
    ['another body', () => pass(ann.id, 'look_at_chart', '{}')],
    ['an old pass', (body: string) => pass(ann.id, 'look_at_chart', body, { iat: 1000, exp: 1060 })],
    ['another audience', (body: string) => pass(ann.id, 'look_at_chart', body, { aud: 'other' })],
    ['no pass', () => ''],
  ])('refuses %s', async (_name, header) => {
    expect((await call('look_at_chart', {}, header)).status).toBe(401);
  });

  it('runs every read tool, and makes a change once', async () => {
    expect((await call('chart_guide', {})).body.all_chart_types).toHaveLength(20);
    expect((await call('suggest_charts', {})).body.suggestions.length).toBeGreaterThan(0);
    expect((await call('column_values', { column: 'region' })).body.values).toHaveLength(4);
    expect((await call('column_values', { column: 'nope' })).status).toBe(422);
    const args = { actions: [{ type: 'group_by', column: 'product' }], note: 'asked' };
    const first = await call('change_chart', args);
    expect(first.body).toMatchObject({ step: 1 });
    expect((await call('change_chart', args)).body).toEqual(first.body);
    const bad = await call('change_chart', { actions: [{ type: 'group_by', column: 'nope' }] });
    expect(bad.status).toBe(422);
    expect(bad.body.error).toContain('nope');
    expect((await ann.get(`/api/visualizations/${viz.id}`)).body.visualization.stepCount).toBe(2);
    expect((await call('go_to_step', { index: 0 })).body.step).toBe(0);
    expect((await call('go_to_step', { index: 9 })).status).toBe(422);
    expect((await call('drop_tables', {})).status).toBe(404);
  });

  it('does nothing for a user with no chat in flight', async () => {
    const bob = await signUp(t.app, 'bob@example.com');
    const res = await call('look_at_chart', {}, (body) => pass(bob.id, 'look_at_chart', body));
    expect(res.status).toBe(422);
  });
});

describe('the agent service', () => {
  const run = (over: object) => Response.json({ id: 'f'.repeat(32), status: 'done', reason: null, outcome: 'answered', answer: 'Hello.', ...over });

  it('sends the question with the history, and uses fixed words for a refusal', async () => {
    const fetcher = vi.fn<typeof fetch>(async () => run({}));
    const provider = new AgentServiceProvider(AGENTS, fetcher);
    const history = [{ role: 'user' as const, content: 'a' }, { role: 'assistant' as const, content: 'b' }, { role: 'user' as const, content: 'unanswered' }];
    expect(await provider.reply({ userId: 'u1', vizId: 'v', history, message: 'hi' })).toBe('Hello.');
    const [url, init] = fetcher.mock.calls[0]!;
    expect(String(url)).toBe('https://agents.test/v1/runs?wait=50');
    expect((init!.headers as any)['X-Org-Id']).toBe('u1');
    expect(JSON.parse(String(init!.body))).toMatchObject({ agent: 'viz', user_id: 'u1', message: 'hi', history: history.slice(0, 2) });
    fetcher.mockImplementation(async () => run({ outcome: 'not_here', answer: 'whatever' }));
    expect(await provider.reply({ userId: 'u1', vizId: 'v', history: [], message: 'poem' })).toBe(REFUSAL);
  });

  const chatWith = async (provider: AgentProvider, email: string, message: string) => {
    const x = await setup({ agents: provider });
    const user = await signUp(x.app, email);
    const mine = await newViz(user);
    const res = await user.post(`/api/visualizations/${mine.id}/chat`, { rev: mine.rev, message });
    await x.db.close();
    return res.body;
  };

  it('falls back to the built-in assistant when the service fails', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const down = new AgentServiceProvider(AGENTS, async () => { throw new Error('down'); });
    const { visualization, reply } = await chatWith(down, 'c@example.com', 'group by product');
    expect(visualization.stepCount).toBe(2);
    expect(reply.steps).toEqual([1]);
    warn.mockRestore();
  });

  it('does not change the chart twice when the service fails after a change', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const x = await setup();
    const app = (await import('../server/app')).createApp({
      db: x.db, config: x.config,
      agents: {
        async reply({ userId, vizId }) {
          await tools.change_chart!({ db: x.db, userId, vizId }, { actions: [{ type: 'group_by', column: 'product' }] });
          throw new Error('lost');
        },
      },
    });
    const user = await signUp(app, 'd@example.com');
    const mine = await newViz(user);
    const res = await user.post(`/api/visualizations/${mine.id}/chat`, { rev: mine.rev, message: 'group by region' });
    expect(res.body.visualization.stepCount).toBe(2);
    expect(res.body.reply).toMatchObject({ steps: [1] });
    expect(res.body.reply.content).toContain('Grouped by product');
    await x.db.close();
    warn.mockRestore();
  });
});

describe('the agents file', () => {
  it('fits what the service accepts', () => {
    const agent = agentsFile.agents.viz;
    expect(agent.tools.map((x) => x.name)).toEqual(Object.keys(tools));
    for (const tool of agent.tools) {
      expect(tool.parameters).toMatchObject({ type: 'object', additionalProperties: false });
      expect(JSON.stringify(tool.parameters)).not.toContain('$ref');
    }
    // Longer, and the service doesn't start.
    expect(agent.scope.about.length).toBeLessThanOrEqual(2000);
    expect(agent.scope.not_about.length).toBeLessThanOrEqual(1000);
  });
});

it('agents.json is what `npm run agents` would write', () => {
  const committed = readFileSync(new URL('../agents/agents.json', import.meta.url), 'utf8');
  expect(committed, 'agents.json is stale: run `npm run agents`').toBe(agentsJson());
});

it('says what a run cost, also one that failed', async () => {
  const spent: unknown[] = [];
  const answering = (run: object) => new AgentServiceProvider(AGENTS, async () => Response.json({ reason: null, outcome: 'answered', answer: 'Hi.', ...run }));
  const input = { userId: 'u', vizId: 'v', history: [], message: 'hi', cost: (c: unknown) => spent.push(c) };
  await answering({ status: 'done', cost_usd: 0.0012 }).reply(input);
  await expect(answering({ status: 'failed', answer: null, cost_usd: 0.004 }).reply(input)).rejects.toThrow();
  expect(spent).toEqual([{ usd: 0.0012, started: true }, { usd: 0.004, started: false }]);
});
