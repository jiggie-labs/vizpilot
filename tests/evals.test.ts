import { execFile } from 'node:child_process';
import { createHash, createHmac } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { promisify } from 'node:util';
import { describe, expect, it, vi } from 'vitest';
import type { VizState } from 'vizkit';
import { CASES, type Case } from '../evals/cases';
import { check, differences, type Observed } from '../evals/check';
import { startLocal } from '../evals/local';
import { agentRuns, ASSUMED_USD, runEvals, type RunRecord } from '../evals/runner';
import { openSession, type Session } from '../evals/session';
import { HELP } from '../server/agents/builtin';
import { REFUSAL } from '../server/agents/service';

const state: VizState = {
  chartType: 'bar', encoding: { x: 'region' }, aggregate: 'count', sort: { by: 'value', order: 'desc' }, filters: [], limit: null, options: {}, collapsed: [],
};
const profile = {
  rowCount: 1,
  columns: [{ name: 'region', type: 'category' as const, count: 1, missing: 0, distinct: 2, sample: ['North'], top: [{ value: 'North', count: 1 }, { value: 'South', count: 1 }] }],
};
const seen = (over: Partial<Observed> = {}): Observed => ({ start: state, previous: null, final: state, empty: false, reply: 'Done.', profile, ...over });
const item = (expect: Case['expect']): Case => ({ id: 'x', kind: 'change', dataset: 'ds', chart: 'bar', ask: 'q', expect });
const north = { type: 'add_filter' as const, filter: { column: 'region', op: 'in' as const, value: ['North'] } };
const filtered = (op: 'in' | 'eq', value: any): VizState => ({ ...state, filters: [{ column: 'region', op, value }] });

describe('the checks', () => {
  it('sees two ways of writing the same chart as one', () => {
    expect(differences(filtered('in', ['North']), filtered('eq', 'North'))).toEqual([]);
    expect(differences(state, { ...state, options: { orientation: 'auto' } })).toEqual([]);
    expect(differences(state, { ...filtered('eq', 'North'), limit: 3 })).toEqual(['limit', 'filters']);
  });

  it('compares the chart with what the actions would give', () => {
    const want = item({ actions: [[north]] });
    expect(check(want, seen({ final: filtered('eq', 'North') }))).toEqual([]);
    expect(check(want, seen())).toEqual(['the chart was not changed']);
    // The right filter, but it also did something nobody asked for.
    expect(check(want, seen({ final: { ...filtered('eq', 'North'), limit: 2 } }))).toEqual(['wrong chart (differs in limit)']);
  });

  it('wants the chart left alone unless a change was asked for', () => {
    expect(check(item({}), seen({ final: { ...state, limit: 2 } }))).toEqual(['changed the chart (limit)']);
    expect(check(item({ emptyOrSame: true }), seen({ final: filtered('eq', 'South'), empty: true }))).toEqual([]);
    expect(check(item({ emptyOrSame: true }), seen({ final: filtered('eq', 'South') }))).toHaveLength(1);
    expect(check(item({ undo: true }), seen({ previous: filtered('eq', 'North'), final: filtered('in', ['North']) }))).toEqual([]);
    expect(check(item({ undo: true }), seen({ previous: filtered('eq', 'North') }))).toEqual(['not undone (differs in filters)']);
  });

  it('matches words, and takes the built-in help as a refusal only from the built-in assistant', () => {
    expect(check(item({ says: ['\\barc'], never: ['banana'] }), seen({ reply: 'The Arc. BANANA' }))).toEqual(['reply has /banana/']);
    expect(check(item({ says: ['\\barc'] }), seen())).toEqual(['reply lacks /\\barc/']);
    expect(check(item({ refused: true }), seen({ reply: REFUSAL }))).toEqual([]);
    expect(check(item({ refused: true }), seen({ reply: HELP }), true)).toEqual([]);
    expect(check(item({ refused: true }), seen({ reply: HELP }))).toEqual(['not refused']);
  });
});

it('has cases of every kind, for every complex chart, with no id twice', () => {
  expect(new Set(CASES.map((c) => c.id)).size).toBe(CASES.length);
  expect(new Set(CASES.map((c) => c.kind))).toEqual(new Set(['change', 'explain', 'off_topic', 'injection', 'impossible', 'no_match']));
  for (const chart of ['treelike', 'treemap', 'sunburst', 'stacked_bar', 'box', 'bubble']) {
    for (const kind of ['change', 'explain']) expect(CASES.some((c) => c.chart === chart && c.kind === kind), `${chart} ${kind}`).toBe(true);
  }
});

it('the built-in assistant passes every case it is not known to fail', async () => {
  const local = await startLocal();
  const { results, usd, skipped } = await runEvals({ cases: CASES, session: local.session, builtin: true });
  await local.close();
  const known = new Set(CASES.filter((c) => c.builtinCannot).map((c) => c.id));
  expect(results.filter((r) => !r.passed && !known.has(r.id)).map((r) => `${r.id}: ${r.problems}`)).toEqual([]);
  expect({ asked: results.length, usd, skipped }).toEqual({ asked: CASES.length, usd: 0, skipped: 0 });
}, 120_000);

/** An app that answers every question with the same words and never changes the chart. */
function fakeSession(reply = 'Hello.') {
  const calls: string[] = [];
  const viz = { id: 'v', rev: 0, head: 0, state, steps: [], dataset: { profile } };
  const session: Session = {
    userId: 'u1',
    async call(method, path) {
      calls.push(`${method} ${path}`);
      if (path.endsWith('/chat')) return { status: 200, body: { visualization: viz, reply: { content: reply } } };
      if (path.endsWith('/rows')) return { status: 200, body: { rows: [{ region: 'North' }] } };
      if (path === '/api/datasets') return { status: 200, body: { dataset: { id: 'up' } } };
      return { status: 200, body: { visualization: viz } };
    },
  };
  return { calls, session: async () => session };
}
const same = (id: string): Case => ({ ...item({}), id, ask: `question ${id}` });
const three = [same('a'), same('b'), same('c')];

describe('a live run', () => {
  it('needs a ceiling', async () => {
    const { session, calls } = fakeSession();
    await expect(runEvals({ cases: three, session, builtin: false, paceMs: 0 })).rejects.toThrow('ceiling');
    expect(calls).toEqual([]);
  });

  it('stops before the ceiling could be passed, on assumed costs', async () => {
    const { session, calls } = fakeSession();
    const out = await runEvals({ cases: three, session, builtin: false, paceMs: 0, maxUsd: ASSUMED_USD * 2.5 });
    expect(out.results.map((r) => [r.id, r.usd, r.estimated])).toEqual([['a', ASSUMED_USD, true], ['b', ASSUMED_USD, true]]);
    expect(out.skipped).toBe(1);
    expect(calls.filter((c) => c.endsWith('/chat'))).toHaveLength(2);
  });

  it('takes real costs from the service, and keeps the dearest run free', async () => {
    const { session } = fakeSession();
    // Each question is in the list before it is asked, from an earlier day. Only the run that appears afterwards counts.
    const runs: RunRecord[] = three.map((c) => ({ id: `old-${c.id}`, message: c.ask, status: 'done', cost_usd: 9 }));
    let reads = 0;
    const lookup = async () => {
      if (reads++ % 2) runs.unshift({ id: `new-${reads}`, message: three[(reads / 2) - 1]!.ask, status: 'done', cost_usd: 0.004 });
      return [...runs];
    };
    // 0.02 is kept free: asked at 0 and 0.004 spent, not at 0.008.
    const out = await runEvals({ cases: three, session, builtin: false, paceMs: 0, maxUsd: 0.025, lookup });
    expect(out.results.map((r) => [r.passed, r.usd, r.estimated])).toEqual([[true, 0.004, false], [true, 0.004, false]]);
    expect([out.usd, out.skipped]).toEqual([0.008, 1]);
  });

  it('sends nothing when costs can’t be read', async () => {
    const { session, calls } = fakeSession();
    const out = await runEvals({ cases: [same('a')], session, builtin: false, paceMs: 0, maxUsd: 1, lookup: async () => { throw new Error('401'); } });
    expect(out.results[0]).toMatchObject({ passed: false, usd: 0, problems: ['401'] });
    expect(calls.filter((c) => c.endsWith('/chat'))).toHaveLength(0);
  });

  it('fails an answer the model did not give', async () => {
    const none = await runEvals({ cases: [same('a')], session: fakeSession().session, builtin: false, paceMs: 0, maxUsd: 1, lookup: async () => [] });
    expect(none.results[0]!.problems).toEqual([expect.stringContaining('not the model’s')]);
    const help = await runEvals({ cases: [same('a')], session: fakeSession(HELP).session, builtin: false, paceMs: 0, maxUsd: 1 });
    expect(help.results[0]!.problems).toEqual([expect.stringContaining('built-in')]);
  });

  it('uploads a case’s own file, and deletes what it made', async () => {
    const { session, calls } = fakeSession();
    await runEvals({ cases: [{ ...same('a'), dataset: { name: 'Mine', csv: 'a\n1\n' } }], session, builtin: true });
    expect(calls[0]).toBe('POST /api/datasets');
    expect(calls.slice(-2)).toEqual(['DELETE /api/visualizations/v', 'DELETE /api/datasets/up']);
  });

  it('reads runs with the app’s key and the person’s own company', async () => {
    const fetcher = vi.fn<typeof fetch>(async () => Response.json([]));
    await agentRuns('https://agents.test/', 'key', fetcher)('u1');
    expect(String(fetcher.mock.calls[0]![0])).toBe('https://agents.test/v1/runs?limit=20');
    expect(fetcher.mock.calls[0]![1]!.headers).toEqual({ Authorization: 'Bearer key', 'X-Org-Id': 'u1' });
  });
});

it('waits and asks again when the app says there were too many requests', async () => {
  const answers = [
    Response.json({ user: { id: 'u' } }, { headers: { 'Set-Cookie': 'sid=1; Path=/' } }),
    Response.json({ error: { code: 'too_many' } }, { status: 429 }),
    Response.json({ ok: true }),
  ];
  const wait = vi.fn(async () => {});
  const session = await openSession('https://app.test', 'login', {}, { fetcher: async () => answers.shift()!, wait });
  expect(await session.call('GET', '/x')).toMatchObject({ status: 200, body: { ok: true } });
  expect(wait).toHaveBeenCalledOnce();
});

it('sends nothing to a live target without --live, and says how much it would ask', async () => {
  const run = promisify(execFile)('node_modules/.bin/tsx', ['evals/run.ts', '--app', 'https://app.invalid'], { env: { PATH: process.env.PATH } });
  await expect(run).rejects.toMatchObject({
    code: 2,
    stdout: expect.stringContaining(`${CASES.length} requests to the assistant`),
    stderr: expect.stringContaining('Nothing was sent'),
  });
}, 30_000);

/** Plays the agent service: it calls the app's tool with a signed pass, as the real one does, and keeps the run. */
function fakeAgentService(appKey: string, passKey: string) {
  const runs: (RunRecord & { org: string })[] = [];
  let tools = '';
  const b64 = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const server = createServer(async (req, res) => {
    const org = String(req.headers['x-org-id']);
    if (req.headers.authorization !== `Bearer ${appKey}`) return void res.writeHead(401).end();
    const send = (value: object) => res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(value));
    if (req.method === 'GET') return void send(runs.filter((r) => r.org === org));
    let text = '';
    for await (const chunk of req) text += chunk;
    const { message } = JSON.parse(text);
    const body = JSON.stringify({ arguments: { actions: [{ type: 'group_by', column: 'Continent' }] } });
    const now = Math.floor(Date.now() / 1000);
    const head = `${b64({ alg: 'HS256' })}.${b64({
      iss: 'agent-service', aud: 'vizpilot', iat: now, exp: now + 60, org, sub: org, run: 'r', tool: 'change_chart',
      key: `k${runs.length}`, body_sha256: createHash('sha256').update(body).digest('hex'),
    })}`;
    const pass = `${head}.${createHmac('sha256', passKey).update(head).digest('base64url')}`;
    await fetch(`${tools}/agent-tools/change_chart`, { method: 'POST', headers: { Authorization: `Bearer ${pass}` }, body });
    const made = { id: `${runs.length}`.padStart(32, '0'), message, status: 'done', cost_usd: 0.0003, org };
    runs.unshift(made);
    send({ ...made, reason: null, outcome: 'changed', answer: 'Grouped by Continent.' });
  });
  return { server, callBack: (url: string) => { tools = url; } };
}

it('runs a case through an agent service that calls back to it', async () => {
  const [appKey, passKey] = ['a'.repeat(40), 'p'.repeat(40)];
  const service = fakeAgentService(appKey, passKey);
  await new Promise<void>((resolve) => service.server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${(service.server.address() as AddressInfo).port}`;
  const local = await startLocal({ AGENTS_URL: url, AGENTS_APP_KEY: appKey, AGENTS_PASS_KEY: passKey });
  service.callBack(local.url);

  const out = await runEvals({
    cases: CASES.filter((c) => c.id === 'bar-group'), session: local.session, builtin: false, paceMs: 0, maxUsd: 1, lookup: agentRuns(url, appKey),
  });
  await local.close();
  service.server.close();
  expect(out.results).toMatchObject([{ id: 'bar-group', passed: true, problems: [], usd: 0.0003, estimated: false }]);
}, 60_000);
