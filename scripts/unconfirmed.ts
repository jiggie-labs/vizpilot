/**
 * `npm run unconfirmed`: see docs/deploy.md. The database address comes only from DATABASE_URL, never from an argument. It
 * doesn't change the database's tables: the app does that when it starts.
 */
import { createInterface } from 'node:readline/promises';
import { unconfirmedCommand } from '../server/auth/unconfirmed';
import { createDb } from '../server/db';

if (!process.env.DATABASE_URL) {
  console.error('Set DATABASE_URL to the database to look at. See "Unconfirmed accounts" in docs/deploy.md.');
  process.exit(1);
}
const db = await createDb(process.env.DATABASE_URL);
/** Only what is typed at a terminal counts: nothing piped in can delete an account. */
async function ask(question: string): Promise<string> {
  if (!process.stdin.isTTY) return '';
  const terminal = createInterface({ input: process.stdin, output: process.stdout });
  try {
    return await terminal.question(question);
  } finally {
    terminal.close();
  }
}
try {
  process.exitCode = await unconfirmedCommand(db, process.argv.slice(2), console.log, ask);
} finally {
  await db.close();
}
