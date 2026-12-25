// Asks each case's question through the app's API, on a new chart, and checks what came of it.
import { computeView } from 'vizkit';
import type { VizState } from 'vizkit';
import { HELP } from '../server/agents/builtin';
import type { Case } from './cases';
import { check } from './check';
import type { Session } from './session';

/** The most the agent service lets one run cost (AGENTS_USD_PER_RUN in deploy.yml). */
export const MAX_RUN_USD = 0.02;
/** Charged for a question whose real cost can't be read. On purpose more than we expect: see docs/evals.md. */
export const ASSUMED_USD = 0.002;
/** The agent service takes 15 runs a minute from one account. Past that the built-in assistant answers instead. */
export const PACE_MS = 4500;

export interface RunRecord {
  id: string;
  message: string;
  status: string;
  cost_usd: number;
}

/** A company's latest runs, newest first. */
export type Lookup = (org: string) => Promise<RunRecord[]>;

export const agentRuns = (url: string, appKey: string, fetcher: typeof fetch = fetch): Lookup => async (org) => {
  const response = await fetcher(`${url.replace(/\/$/, '')}/v1/runs?limit=20`, {
    headers: { Authorization: `Bearer ${appKey}`, 'X-Org-Id': org }, redirect: 'error', signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) throw new Error(`the agent service answered ${response.status}`);
  return (await response.json()) as RunRecord[];
};

export interface Result {
  id: string;
  kind: Case['kind'];
  round: number;
  passed: boolean;
  problems: string[];
  seconds: number;
  usd: number;
  /** The cost is the assumed one, not one the service reported. */
  estimated: boolean;
  reply: string;
}

export interface Options {
  cases: Case[];
  /** The session for the next question. */
  session: () => Promise<Session>;
  /** The built-in assistant: free, and no cost ceiling applies. Anything else is taken to cost money. */
  builtin: boolean;
  times?: number;
  /** Stop before a question that could take the total past this. Needed unless `builtin`. */
  maxUsd?: number;
  /** Reads real costs, and tells whether the model answered at all. */
  lookup?: Lookup;
  /** The least time from one question to the next in a live run. Default: PACE_MS. */
  paceMs?: number;
  report?: (result: Result) => void;
}

/** Replies only the built-in assistant gives. The app falls back to it without saying so when the service fails. */
const fromBuiltin = (reply: string) =>
  reply === HELP || /^(Charts that fit this dataset:|I made this change, but couldn't finish)|so the built-in assistant answered\./.test(reply);

const ok = (answer: { status: number; body: any }, what: string) => {
  if (answer.status !== 200) throw new Error(`${what} answered ${answer.status}: ${answer.body?.error?.message ?? ''}`);
  return answer.body;
};

async function ask(item: Case, round: number, session: Session, options: Options): Promise<Result> {
  const result: Result = { id: item.id, kind: item.kind, round, passed: false, problems: [], seconds: 0, usd: 0, estimated: false, reply: '' };
  const { call } = session;
  let uploaded: string | null = null;
  let vizId: string | null = null;
  let sent = false;
  /** Runs from before this question, which may have asked the same. */
  let earlier = new Set<string>();
  try {
    let datasetId = typeof item.dataset === 'string' ? item.dataset : '';
    if (typeof item.dataset !== 'string') {
      const form = new FormData();
      form.set('name', item.dataset.name);
      form.set('file', new Blob([item.dataset.csv], { type: 'text/csv' }), 'eval.csv');
      datasetId = uploaded = ok(await call('POST', '/api/datasets', form), 'the upload').dataset.id as string;
    }
    let viz = ok(await call('POST', '/api/visualizations', { datasetId, chartType: item.chart, name: `Eval ${item.id}` }), 'the new chart').visualization;
    vizId = viz.id;
    if (item.setup?.length) {
      viz = ok(await call('POST', `/api/visualizations/${viz.id}/actions`, { rev: viz.rev, actions: item.setup }), 'the setup').visualization;
    }
    const start: VizState = viz.state;
    const previous: VizState | null = viz.head > 0 ? viz.steps[viz.head - 1].state : null;

    // Read before anything is spent: if costs can't be read now, the question isn't sent.
    if (!options.builtin && options.lookup) earlier = new Set((await options.lookup(session.userId)).map((r) => r.id));
    const began = Date.now();
    sent = true;
    const answer = await call('POST', `/api/visualizations/${viz.id}/chat`, { rev: viz.rev, message: item.ask });
    result.seconds = (Date.now() - began) / 1000;
    const { visualization, reply } = ok(answer, 'the chat');
    result.reply = reply.content;

    const profile = visualization.dataset.profile;
    const { rows } = ok(await call('GET', `/api/datasets/${datasetId}/rows`), 'the rows');
    const empty = computeView(visualization.state, rows, profile).kind === 'empty';
    result.problems = check(item, { start, previous, final: visualization.state, empty, reply: reply.content, profile }, options.builtin);
  } catch (error) {
    result.problems = [error instanceof Error ? error.message : String(error)];
  }

  // Once a question was sent it may have cost money, whatever came of it.
  if (!options.builtin && sent) {
    let mine: RunRecord[] = [];
    if (options.lookup) {
      try {
        mine = (await options.lookup(session.userId)).filter((r) => r.message === item.ask && !earlier.has(r.id));
        if (!mine.some((r) => r.status === 'done')) result.problems.push('the agent service didn’t finish a run for this, so the reply is not the model’s');
      } catch (error) {
        result.problems.push(`the cost couldn’t be read: ${error instanceof Error ? error.message : 'error'}`);
      }
    } else if (fromBuiltin(result.reply)) result.problems.push('this is the built-in assistant’s reply, so the model didn’t answer');
    result.estimated = !mine.length;
    result.usd = mine.length ? mine.reduce((sum, r) => sum + r.cost_usd, 0) : ASSUMED_USD;
  }

  // Leave nothing behind. A chart goes before the dataset it uses.
  try {
    if (vizId) await call('DELETE', `/api/visualizations/${vizId}`);
    if (uploaded) await call('DELETE', `/api/datasets/${uploaded}`);
  } catch {
    // The verdict stands; a chart named "Eval ..." is left in the account.
  }
  result.passed = !result.problems.length;
  return result;
}

/** One question at a time, so that the ceiling holds. */
export async function runEvals(options: Options): Promise<{ results: Result[]; usd: number; skipped: number }> {
  const { cases, builtin, times = 1, maxUsd } = options;
  if (!builtin && !(maxUsd! > 0)) throw new Error('A live run needs a cost ceiling above 0.');
  const results: Result[] = [];
  const pace = builtin ? 0 : options.paceMs ?? PACE_MS;
  let last = 0;
  // Kept free for the next question, so that even the dearest one can't pass the ceiling.
  const reserve = options.lookup ? MAX_RUN_USD : ASSUMED_USD;
  let usd = 0;
  for (let round = 1; round <= times; round++) {
    for (const item of cases) {
      if (!builtin && usd + reserve > maxUsd!) return { results, usd, skipped: cases.length * times - results.length };
      const session = await options.session();
      if (pace) await new Promise((resolve) => setTimeout(resolve, last + pace - Date.now()));
      last = Date.now();
      const result = await ask(item, round, session, options);
      usd += result.usd;
      results.push(result);
      options.report?.(result);
    }
  }
  return { results, usd, skipped: 0 };
}
