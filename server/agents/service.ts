import { randomUUID } from 'node:crypto';
import type { AgentServiceConfig } from '../config';
import type { AgentProvider, Turn } from './provider';

/** Always these words when a question does not belong here, whatever the model wrote. */
export const REFUSAL = 'I can only help with charts, data visualization, your dataset and this app. Ask me about one of those.';

/** The service holds the request open this long. */
const WAIT_SECONDS = 50;
/** On top of that, for a service that has to start first. */
const START_SECONDS = 25;
const MAX_TURNS = 10;
const MAX_HISTORY_CHARACTERS = 20_000;

interface Run {
  id?: string;
  status: 'running' | 'waiting_for_approval' | 'done' | 'failed' | 'stopped';
  reason: string | null;
  outcome: string | null;
  answer: string | null;
  cost_usd?: number;
}

/** Earlier questions with their answers, newest kept, ending with an answer. */
export function earlierTurns(history: Turn[]): Turn[] {
  const turns: [Turn, Turn][] = [];
  for (let i = 0; i + 1 < history.length; i++) {
    const [asked, answered] = [history[i]!, history[i + 1]!];
    if (asked.role !== 'user' || answered.role !== 'assistant' || answered.content === REFUSAL) continue;
    if (!asked.content || !answered.content) continue;
    turns.push([{ role: 'user', content: asked.content }, { role: 'assistant', content: answered.content }]);
  }
  const kept: typeof turns = [];
  let size = 0;
  for (const turn of turns.slice(-MAX_TURNS).reverse()) {
    size += turn[0].content.length + turn[1].content.length;
    if (size > MAX_HISTORY_CHARACTERS) break;
    kept.unshift(turn);
  }
  return kept.flat();
}

/** Asks this app's own copy of the agent service. Only the server knows its key. */
export class AgentServiceProvider implements AgentProvider {
  constructor(private readonly config: AgentServiceConfig, private readonly fetcher: typeof fetch = fetch) {}

  async reply({ userId, orgId = userId, history, message, cost }: Parameters<AgentProvider['reply']>[0]): Promise<string> {
    const run = await this.ask(orgId, {
      request_id: randomUUID(), agent: 'viz', user_id: userId, message, history: earlierTurns(history),
    });
    if (typeof run.cost_usd === 'number') cost?.({ usd: run.cost_usd, failed: run.status !== 'done' });
    if (run.status === 'done' && (run.outcome === 'refused' || run.outcome === 'not_here')) return REFUSAL;
    if (run.status === 'done' && run.answer?.trim()) return run.answer.trim();
    // A run that goes on could change the chart after we've answered.
    if (run.status === 'running' && run.id && /^[0-9a-f]{32}$/.test(run.id)) await this.stop(orgId, userId, run.id);
    // The reason is one of the service's own fixed sentences. It holds no client text.
    throw new Error(`the run ended as ${run.status}: ${run.reason ?? 'no answer'}`);
  }

  private headers(orgId: string) {
    return { Authorization: `Bearer ${this.config.appKey}`, 'X-Org-Id': orgId, 'Content-Type': 'application/json' };
  }

  private async stop(orgId: string, userId: string, runId: string): Promise<void> {
    await this.fetcher(`${this.config.url}/v1/runs/${runId}/stop`, {
      method: 'POST', headers: this.headers(orgId), body: JSON.stringify({ by: userId }), redirect: 'error', signal: AbortSignal.timeout(5000),
    }).catch(() => {});
  }

  private async ask(orgId: string, body: Record<string, unknown>): Promise<Run> {
    const request = () => this.fetcher(`${this.config.url}/v1/runs?wait=${WAIT_SECONDS}`, {
      method: 'POST',
      headers: this.headers(orgId),
      body: JSON.stringify(body),
      redirect: 'error',
      signal: AbortSignal.timeout((WAIT_SECONDS + START_SECONDS) * 1000),
    });
    // Once more after a dropped connection or a failed start. The same request_id never starts a second run.
    const response = await request().then((r) => (r.status >= 500 ? request() : r), (e) => {
      if (e?.name === 'TimeoutError') throw e;
      return request();
    });
    if (!response.ok) throw new Error(`the service answered ${response.status}`);
    return (await response.json()) as Run;
  }
}
