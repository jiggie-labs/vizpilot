import { createHmac } from 'node:crypto';
import type { ClientRateLimitInfo, Options, Store } from 'express-rate-limit';
import type { Db } from '../db';

/** How often one process clears out the counters that have run out. */
const CLEAN_EVERY_MS = 10 * 60_000;

/**
 * express-rate-limit counters in the database, so that a limit holds however many instances there are, and after a restart.
 * Keys hold IP addresses and account ids, so only a keyed hash of them is stored.
 */
export class DbLimitStore implements Store {
  readonly localKeys = false;
  readonly prefix: string;
  private windowMs = 60_000;
  private cleaned = 0;

  constructor(private readonly db: Db, name: string, private readonly secret: string) {
    this.prefix = `${name}:`;
  }

  init(options: Options) {
    this.windowMs = options.windowMs;
  }

  private key(key: string) {
    return this.prefix + createHmac('sha256', this.secret).update(key).digest('base64url');
  }

  async increment(key: string): Promise<ClientRateLimitInfo> {
    if (Date.now() - this.cleaned > CLEAN_EVERY_MS) {
      this.cleaned = Date.now();
      await this.db.query('DELETE FROM rate_limits WHERE reset_at < now()');
    }
    // One statement, so that requests arriving together are all counted.
    const [row] = await this.db.query(
      `INSERT INTO rate_limits AS r (key, hits, reset_at) VALUES ($1, 1, now() + $2::int * interval '1 millisecond')
       ON CONFLICT (key) DO UPDATE SET
         hits = CASE WHEN r.reset_at <= now() THEN 1 ELSE r.hits + 1 END,
         reset_at = CASE WHEN r.reset_at <= now() THEN excluded.reset_at ELSE r.reset_at END
       RETURNING hits, reset_at`,
      [this.key(key), this.windowMs],
    );
    return { totalHits: row!.hits, resetTime: new Date(row!.reset_at) };
  }

  async decrement(key: string): Promise<void> {
    await this.db.query('UPDATE rate_limits SET hits = greatest(hits - 1, 0) WHERE key = $1 AND reset_at > now()', [this.key(key)]);
  }

  async resetKey(key: string): Promise<void> {
    await this.db.query('DELETE FROM rate_limits WHERE key = $1', [this.key(key)]);
  }
}
