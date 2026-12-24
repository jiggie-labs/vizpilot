// The app on this computer, for the runner to question: an empty database in memory with the sample datasets.
import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { createApp } from '../server/app';
import { loadConfig } from '../server/config';
import { createDb } from '../server/db';
import { migrate } from '../server/db/migrate';
import { seed } from '../server/seed';
import { openSession, type Session } from './session';

/** A new account is made after this many questions, to stay under the chat's limit of 20 a minute for each. */
const PER_ACCOUNT = 15;

/**
 * `env` holds the agent service's settings, as for the app itself (AGENTS_URL and its two keys). Empty: the built-in assistant.
 * Nothing else is read from the environment, so this can't reach a real database.
 */
export async function startLocal(env: Record<string, string | undefined> = {}, port = 0) {
  const config = loadConfig(env, { scryptCost: 2 ** 10 });
  const db = await createDb();
  await migrate(db);
  await seed(db);
  const server = createApp({ db, config }).listen(port, '127.0.0.1');
  await new Promise<void>((resolve, reject) => server.once('listening', resolve).once('error', reject));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  let session: Session | null = null;
  let asked = 0;
  return {
    url,
    /** The session for the next question. */
    async session(): Promise<Session> {
      if (!session || asked++ >= PER_ACCOUNT) {
        session = await openSession(url, 'signup', { email: `eval-${randomUUID()}@example.com`, password: randomUUID(), name: 'Eval' });
        asked = 1;
      }
      return session;
    },
    async close() {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
      await db.close();
    },
  };
}
