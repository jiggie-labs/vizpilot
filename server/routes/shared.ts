import type { createReader } from '../datasets/reader';
import type { AgentProvider } from '../agents/provider';
import type { Removals } from '../agents/removals';
import type { Config } from '../config';
import type { Db } from '../db';

export interface Services {
  db: Db;
  config: Config;
  /** Reads an upload, one large file at a time. */
  readFile: ReturnType<typeof createReader>;
  /** Null: only the built-in assistant. */
  agents: AgentProvider | null;
  removals: Removals;
}
