import type { Db } from './index';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id text PRIMARY KEY,
  email text NOT NULL UNIQUE,
  name text NOT NULL,
  password_hash text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS oauth_accounts (
  provider text NOT NULL,
  provider_user_id text NOT NULL,
  user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  PRIMARY KEY (provider, provider_user_id)
);
CREATE TABLE IF NOT EXISTS sessions (
  id text PRIMARY KEY,
  user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL
);
CREATE TABLE IF NOT EXISTS password_resets (
  token_hash text PRIMARY KEY,
  user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL,
  used_at timestamptz
);
CREATE TABLE IF NOT EXISTS datasets (
  id text PRIMARY KEY,
  owner_id text REFERENCES users(id) ON DELETE CASCADE,
  name text NOT NULL,
  description text NOT NULL DEFAULT '',
  source text,
  row_count int NOT NULL,
  column_count int NOT NULL,
  profile jsonb NOT NULL,
  data bytea NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS visualizations (
  id text PRIMARY KEY,
  owner_id text REFERENCES users(id) ON DELETE CASCADE,
  dataset_id text NOT NULL REFERENCES datasets(id),
  name text NOT NULL,
  description text NOT NULL DEFAULT '',
  chart_type text NOT NULL,
  head int NOT NULL DEFAULT 0,
  rev int NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS steps (
  viz_id text NOT NULL REFERENCES visualizations(id) ON DELETE CASCADE,
  idx int NOT NULL,
  state jsonb NOT NULL,
  summary text NOT NULL,
  by text NOT NULL,
  actions jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (viz_id, idx)
);
CREATE TABLE IF NOT EXISTS chat_messages (
  id text PRIMARY KEY,
  seq bigserial,
  viz_id text NOT NULL REFERENCES visualizations(id) ON DELETE CASCADE,
  role text NOT NULL,
  content text NOT NULL,
  steps jsonb NOT NULL DEFAULT '[]',
  steps_discarded boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);
-- A visualization is private unless it has a row here. The chart is a copy: later edits don't change it.
CREATE TABLE IF NOT EXISTS publications (
  viz_id text PRIMARY KEY REFERENCES visualizations(id) ON DELETE CASCADE,
  slug text NOT NULL UNIQUE,
  name text NOT NULL,
  state jsonb NOT NULL,
  chart jsonb NOT NULL,
  published_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS agent_turns (
  user_id text PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  viz_id text NOT NULL REFERENCES visualizations(id) ON DELETE CASCADE,
  steps jsonb NOT NULL DEFAULT '[]',
  started_at timestamptz NOT NULL DEFAULT now()
);
-- Changes the agent service has already made, so that a repeated call is answered as the first time.
CREATE TABLE IF NOT EXISTS tool_calls (
  key text PRIMARY KEY,
  answer text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
-- What has been brought over from a browser, so that asking twice doesn't save twice.
CREATE TABLE IF NOT EXISTS imports (
  user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  client_id text NOT NULL,
  target_id text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, client_id)
);
-- How many assistant messages each address has sent without an account. The address is stored hashed.
CREATE TABLE IF NOT EXISTS guest_chats (
  address text PRIMARY KEY,
  used int NOT NULL
);
-- Added by the security pass. Only additions, so that an older release keeps working beside them.
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS created_at timestamptz;
ALTER TABLE sessions ALTER COLUMN created_at SET DEFAULT now();
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS device text;
ALTER TABLE tool_calls ADD COLUMN IF NOT EXISTS user_id text;
-- Rate limit counters, so that a limit holds across instances and restarts. The key is a hash.
CREATE TABLE IF NOT EXISTS rate_limits (
  key text PRIMARY KEY,
  hits int NOT NULL,
  reset_at timestamptz NOT NULL
);
-- Who did what, and when. No names, addresses or content. It outlives the account, so no reference to users.
CREATE TABLE IF NOT EXISTS audit_log (
  id bigserial PRIMARY KEY,
  at timestamptz NOT NULL DEFAULT now(),
  user_id text,
  action text NOT NULL
);
-- The assistant's messages of one day, by account, network address and new accounts together. The keys are hashes.
CREATE TABLE IF NOT EXISTS assistant_use (
  day text NOT NULL,
  key text NOT NULL,
  used int NOT NULL,
  PRIMARY KEY (day, key)
);
-- What is set aside in those counts for messages being answered. One that is old no longer counts. The keys are hashes.
CREATE TABLE IF NOT EXISTS assistant_holds (
  id text NOT NULL,
  day text NOT NULL,
  key text NOT NULL,
  units int NOT NULL,
  started_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (id, key)
);
CREATE INDEX IF NOT EXISTS assistant_holds_count ON assistant_holds (day, key);
CREATE INDEX IF NOT EXISTS audit_user ON audit_log (user_id, at);
-- A fresh sign-in with a provider, before deleting an account without a password. One a session, gone with it.
CREATE TABLE IF NOT EXISTS deletion_checks (
  session_id text PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE,
  user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  provider text NOT NULL,
  state_hash text UNIQUE,
  browser_hash text NOT NULL,
  nonce text NOT NULL,
  verifier text NOT NULL,
  expires_at timestamptz NOT NULL,
  confirmed_at timestamptz
);
-- When the address was shown to be the account's (server/auth/confirm.ts). Empty: not yet, also for every account from before.
ALTER TABLE users ADD COLUMN IF NOT EXISTS email_verified_at timestamptz;
-- Links mailed to confirm an address. Only a hash of each is kept, bound to the account and the address.
CREATE TABLE IF NOT EXISTS email_confirmations (
  token_hash text PRIMARY KEY,
  user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  email text NOT NULL,
  expires_at timestamptz NOT NULL
);
-- What the agent service still has to remove: ids only. A row goes once the service says it is done. No reference to users.
CREATE TABLE IF NOT EXISTS agent_removals (
  org_id text NOT NULL,
  user_id text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  attempts int NOT NULL DEFAULT 0,
  next_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id, user_id)
);
CREATE INDEX IF NOT EXISTS datasets_owner ON datasets (owner_id);
CREATE INDEX IF NOT EXISTS visualizations_owner ON visualizations (owner_id);
CREATE INDEX IF NOT EXISTS chat_viz ON chat_messages (viz_id, seq);
`;

/**
 * Changing a table locks it, while the release before is still serving. A request there that takes the same locks the other
 * way round (a password reset takes `users`, then `sessions`) deadlocks with this, and Postgres ends one of the two.
 */
export async function migrate(db: Db, attempts = 5): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    try {
      await db.transaction(async (tx) => {
        // Two instances starting together must not create the same table at once.
        await tx.query('SELECT pg_advisory_xact_lock(727274)');
        await tx.exec(SCHEMA);
      });
      return;
    } catch (error) {
      if ((error as { code?: string }).code !== '40P01' || attempt >= attempts) throw error;
      await new Promise((resolve) => setTimeout(resolve, attempt * 200));
    }
  }
}
