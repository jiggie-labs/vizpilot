export interface Turn {
  role: 'user' | 'assistant';
  content: string;
}

export interface AgentProvider {
  /** The reply's text. Tool calls change the chart on the way. Throws if no answer could be had. */
  reply(input: {
    userId: string; orgId?: string; vizId: string; history: Turn[]; message: string;
    /** Told what the answer cost, when that is known, also for one that failed. */
    cost?: (spent: { usd: number; failed: boolean }) => void;
  }): Promise<string>;
}
