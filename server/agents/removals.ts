/**
 * Removing what the agent service keeps about someone. The service has its own database, so this can't be part of the
 * transaction that deletes here. Instead that transaction notes what is owed (ids only), and it is asked for until the service
 * says it is done: at once, and after that while the app is being used. There is no scheduler.
 */
import type { AgentServiceConfig } from '../config';
import type { Db, Queryable } from '../db';

/** How long a deletion or a guest's answer waits for the service. What isn't done by then is asked for again. */
const NOW_MS = 8000;
/** Long enough for a service that has to start first. */
const LATER_MS = 30_000;
const BATCH = 20;
const LONGEST_WAIT_MINUTES = 60;

/** `userId` empty: everything of that company, which for an account is all there is. Guests share one company. */
export interface Removal {
  orgId: string;
  userId?: string;
}

/** In the transaction that deletes. Until `next_at`, only the caller's own first try asks for it. */
export async function noteRemoval(tx: Queryable, { orgId, userId = '' }: Removal): Promise<void> {
  await tx.query(
    `INSERT INTO agent_removals (org_id, user_id, next_at) VALUES ($1,$2, now() + interval '1 minute')
     ON CONFLICT (org_id, user_id) DO NOTHING`,
    [orgId, userId],
  );
}

export class Removals {
  private sweptAt = 0;
  private sweeping: Promise<void> | null = null;

  constructor(private readonly db: Db, private readonly config: AgentServiceConfig | null, private readonly everyMs: number) {}

  /** The first try, right after the deletion. Never fails: what isn't done stays noted. */
  async now({ orgId, userId = '' }: Removal): Promise<void> {
    if (!this.config) return;
    try {
      await this.send(orgId, userId, NOW_MS);
    } catch (error) {
      console.warn(`The agent service's records could not be removed yet: ${describe(error)}`);
    }
  }

  /** Asks for what is due, at most once in a while. Called on requests, so it must cost next to nothing. */
  sweep(): Promise<void> {
    if (!this.config || this.sweeping || Date.now() - this.sweptAt < this.everyMs) return this.sweeping ?? Promise.resolve();
    this.sweptAt = Date.now();
    this.sweeping = this.sendDue()
      .catch((error) => console.warn(`The agent service's records could not be removed yet: ${describe(error)}`))
      .finally(() => (this.sweeping = null));
    return this.sweeping;
  }

  private async sendDue(): Promise<void> {
    const due = await this.db.query<{ org_id: string; user_id: string }>(
      `SELECT org_id, user_id FROM agent_removals WHERE next_at <= now() ORDER BY next_at LIMIT ${BATCH}`,
    );
    // The first failure ends the round: a service that is down would fail for all of them.
    for (const row of due) await this.send(row.org_id, row.user_id, LATER_MS);
  }

  private async send(orgId: string, userId: string, timeout: number): Promise<void> {
    const { url, appKey } = this.config!;
    // Put back first, so that whatever happens next, it isn't asked again at once. 1, 2, 4 ... 60 minutes.
    await this.db.query(
      `UPDATE agent_removals SET attempts = attempts + 1,
       next_at = now() + make_interval(mins => LEAST(${LONGEST_WAIT_MINUTES}, power(2, LEAST(attempts, 10))::int))
       WHERE org_id = $1 AND user_id = $2`,
      [orgId, userId],
    );
    // The ids go in a header and the body, which request logs don't keep.
    const response = await fetch(`${url}/v1/forget`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${appKey}`, 'X-Org-Id': orgId, 'Content-Type': 'application/json' },
      body: JSON.stringify(userId ? { user_id: userId } : {}),
      redirect: 'error',
      signal: AbortSignal.timeout(timeout),
    });
    // A service from before this route answers 404. It is asked again later.
    const answer = response.ok ? ((await response.json()) as { forgotten?: unknown }) : null;
    if (answer?.forgotten !== true) throw new Error(`the service answered ${response.status}`);
    await this.db.query('DELETE FROM agent_removals WHERE org_id = $1 AND user_id = $2', [orgId, userId]);
  }
}

const describe = (error: unknown) => (error instanceof Error ? error.message : 'error');
