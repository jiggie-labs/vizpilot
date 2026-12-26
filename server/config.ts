import { shareLimits, type ShareLimits } from './agents/share';
import type { ReaderOptions } from './datasets/reader';

export interface OAuthClient {
  clientId: string;
  clientSecret: string;
}

export interface AgentServiceConfig {
  /** The address of this app's own copy of the agent service. */
  url: string;
  /** The name that passes are made out to. */
  client: string;
  /** We show this to the service. */
  appKey: string;
  /** The service signs each tool call's pass with this. */
  passKey: string;
}

export interface Config {
  production: boolean;
  /** Origin of the web app, for OAuth redirects and reset links. Null: both are off. */
  appUrl: string | null;
  /** scrypt cost (N) for new password hashes. */
  scryptCost: number;
  google: OAuthClient | null;
  github: OAuthClient | null;
  email: { apiKey: string; from: string } | null;
  /** The most emails sent in a day, to all addresses together. */
  mailPerDay: number;
  /** Null: only the built-in rule-based assistant. */
  agents: AgentServiceConfig | null;
  /** How much of the assistant one account or address may have in a day. */
  share: ShareLimits;
  maxRows: number;
  maxColumns: number;
  /** How uploads are read, where it differs from the defaults in datasets/reader.ts. */
  reader?: Partial<ReaderOptions>;
  /** Largest upload, in bytes. */
  maxBytes: number;
  /** How long a guest's message may take to arrive: it holds one of the assistant's few places meanwhile. */
  guestUploadMs: number;
  loginLimits: { perAddress: number; perLogin: number; windowMs: number };
  /** How often, at most, a request looks for removals the agent service still owes. */
  removalSweepMs: number;
}

function agentService(env: NodeJS.ProcessEnv): AgentServiceConfig | null {
  if (!env.AGENTS_URL) return null;
  const url = new URL(env.AGENTS_URL);
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) throw new Error('AGENTS_URL needs https, except on this computer.');
  const [appKey, passKey] = [env.AGENTS_APP_KEY ?? '', env.AGENTS_PASS_KEY ?? ''];
  if (appKey.length < 32 || passKey.length < 32 || appKey === passKey) {
    throw new Error('AGENTS_APP_KEY and AGENTS_PASS_KEY must differ, with at least 32 characters each.');
  }
  return { url: url.origin, client: env.AGENTS_CLIENT || 'vizpilot', appKey, passKey };
}

const oauth = (id?: string, secret?: string): OAuthClient | null => (id && secret ? { clientId: id, clientSecret: secret } : null);
const positive = (value: string | undefined, fallback: number) => (Number(value) > 0 ? Math.floor(Number(value)) : fallback);

export function loadConfig(env: NodeJS.ProcessEnv = process.env, overrides: Partial<Config> = {}): Config {
  // K_SERVICE is set by Cloud Run, so a deploy without NODE_ENV still gets Secure cookies.
  const production = env.NODE_ENV === 'production' || Boolean(env.K_SERVICE);
  return {
    production,
    appUrl: env.APP_URL ? new URL(env.APP_URL).origin : production ? null : 'http://localhost:5173',
    scryptCost: 2 ** 15,
    google: oauth(env.GOOGLE_CLIENT_ID, env.GOOGLE_CLIENT_SECRET),
    github: oauth(env.GITHUB_CLIENT_ID, env.GITHUB_CLIENT_SECRET),
    email: env.RESEND_API_KEY && env.MAIL_FROM ? { apiKey: env.RESEND_API_KEY, from: env.MAIL_FROM } : null,
    // Under the 100 a day of Resend's free plan.
    mailPerDay: positive(env.MAIL_PER_DAY, 90),
    agents: agentService(env),
    share: shareLimits(env),
    maxRows: positive(env.MAX_ROWS, 50_000),
    maxColumns: positive(env.MAX_COLUMNS, 20),
    maxBytes: 10 * 1024 * 1024,
    guestUploadMs: 30_000,
    loginLimits: { perAddress: 30, perLogin: 8, windowMs: 15 * 60_000 },
    removalSweepMs: 60_000,
    ...overrides,
  };
}
