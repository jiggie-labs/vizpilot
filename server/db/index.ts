import { PGlite } from '@electric-sql/pglite';
import pg from 'pg';

export type DbRow = Record<string, any>;

export interface Queryable {
  query<T = DbRow>(sql: string, params?: unknown[]): Promise<T[]>;
  /** Several statements at once, without parameters. */
  exec(sql: string): Promise<void>;
}

export interface Db extends Queryable {
  kind: 'postgres' | 'memory';
  /** Use only `tx` inside `fn`: querying the outer db there deadlocks PGlite. */
  transaction<T>(fn: (tx: Queryable) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

function fromPg(client: pg.Pool | pg.PoolClient): Queryable {
  return {
    async query<T>(sql: string, params: unknown[] = []) {
      return (await client.query(sql, params)).rows as T[];
    },
    async exec(sql) {
      await client.query(sql);
    },
  };
}

function postgres(connectionString: string): Db {
  const pool = new pg.Pool({
    connectionString,
    // Neon needs TLS.
    ssl: /sslmode=disable/.test(connectionString) ? false : { rejectUnauthorized: true },
    max: 5,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
  });
  // Neon drops idle connections. Without a listener that would crash the process.
  pool.on('error', (err) => console.error('database pool error:', err.message));
  return {
    ...fromPg(pool),
    kind: 'postgres',
    async transaction(fn) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const result = await fn(fromPg(client));
        await client.query('COMMIT');
        return result;
      } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        throw err;
      } finally {
        client.release();
      }
    },
    close: () => pool.end(),
  };
}

async function memory(): Promise<Db> {
  // Small buffers: with the defaults, the server does not fit in a 512 MB container.
  const lite = await PGlite.create({ postgresqlconf: ['shared_buffers=16MB', 'wal_buffers=1MB', 'max_connections=5'] } as any);
  const wrap = (c: any): Queryable => ({
    async query<T>(sql: string, params: unknown[] = []) {
      return (await c.query(sql, params)).rows as T[];
    },
    async exec(sql) {
      await c.exec(sql);
    },
  });
  return {
    ...wrap(lite),
    kind: 'memory',
    transaction: (fn) => lite.transaction((tx) => fn(wrap(tx))) as Promise<any>,
    close: () => lite.close(),
  };
}

/** Makes one person's changes that count something happen one after another. `tx` must be a transaction. */
export async function lockUser(tx: Queryable, userId: string): Promise<void> {
  await tx.query('SELECT id FROM users WHERE id = $1 FOR NO KEY UPDATE', [userId]);
}

export async function createDb(databaseUrl?: string): Promise<Db> {
  return databaseUrl ? postgres(databaseUrl) : memory();
}
