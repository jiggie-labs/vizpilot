import type { AgentProvider } from '../agents/provider';
import type { Config } from '../config';
import type { Db } from '../db';

export interface Services {
  db: Db;
  config: Config;
  /** Null: only the built-in assistant. */
  agents: AgentProvider | null;
}
