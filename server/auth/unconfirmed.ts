/** The accounts whose email address is not confirmed, for the person who runs VizPilot (`npm run unconfirmed`). */
import { audit } from '../audit';
import { lockUser, type Db } from '../db';
import { GUEST_PREFIX } from '../routes/guest-chat';
import { deleteRows } from './delete-rows';

export interface Unconfirmed {
  id: string;
  email: string;
  createdAt: Date;
  /** Null: none on record. Sessions go at sign-out, and the security log is kept a year. */
  lastSignIn: Date | null;
  /** 'password' if it has one, and the providers linked to it, each of which verified the address when it was linked. */
  signsInWith: string[];
  datasets: number;
  bytes: number;
  charts: number;
  published: number;
}

export async function listUnconfirmed(db: Db): Promise<Unconfirmed[]> {
  const rows = await db.query(
    `SELECT u.id, u.email, u.created_at, u.password_hash IS NOT NULL AS has_password,
       greatest(
         (SELECT max(s.created_at) FROM sessions s WHERE s.user_id = u.id),
         (SELECT max(a.at) FROM audit_log a WHERE a.user_id = u.id AND a.action IN ('signup', 'login', 'oauth_login'))
       ) AS last_sign_in,
       (SELECT coalesce(string_agg(DISTINCT o.provider, ',' ORDER BY o.provider), '') FROM oauth_accounts o WHERE o.user_id = u.id) AS providers,
       (SELECT count(*) FROM datasets d WHERE d.owner_id = u.id) AS datasets,
       (SELECT coalesce(sum(length(d.data)), 0) FROM datasets d WHERE d.owner_id = u.id) AS bytes,
       (SELECT count(*) FROM visualizations v WHERE v.owner_id = u.id) AS charts,
       (SELECT count(*) FROM publications p JOIN visualizations v ON v.id = p.viz_id WHERE v.owner_id = u.id) AS published
     FROM users u WHERE u.email_verified_at IS NULL AND u.id NOT LIKE $1 ORDER BY u.created_at`,
    [`${GUEST_PREFIX}%`],
  );
  return rows.map((r) => ({
    id: r.id,
    email: r.email,
    createdAt: new Date(r.created_at),
    lastSignIn: r.last_sign_in ? new Date(r.last_sign_in) : null,
    signsInWith: [...(r.has_password ? ['password'] : []), ...(r.providers ? String(r.providers).split(',') : [])],
    datasets: Number(r.datasets),
    bytes: Number(r.bytes),
    charts: Number(r.charts),
    published: Number(r.published),
  }));
}

/** False: left alone, because it is gone or was confirmed meanwhile. */
export async function deleteUnconfirmed(db: Db, userId: string): Promise<boolean> {
  const deleted = await db.transaction(async (tx) => {
    await lockUser(tx, userId);
    const [row] = await tx.query('SELECT 1 AS ok FROM users WHERE id = $1 AND email_verified_at IS NULL', [userId]);
    if (row) await deleteRows(tx, userId);
    return Boolean(row);
  });
  if (deleted) await audit(db, userId, 'account_deleted');
  return deleted;
}

const day = (date: Date) => date.toISOString().slice(0, 10);

export function describeAccounts(accounts: Unconfirmed[], now = Date.now()): string {
  if (!accounts.length) return 'No unconfirmed accounts.';
  const rows = [
    ['ADDRESS', 'AGE (DAYS)', 'LAST SIGN-IN', 'DATASETS', 'MB', 'CHARTS', 'PUBLISHED', 'SIGNS IN WITH'],
    ...accounts.map((a) => [
      // Never a control character in someone's terminal.
      a.email.replace(/[\x00-\x1f\x7f-\x9f]/g, '?'),
      String(Math.floor((now - a.createdAt.getTime()) / (24 * 60 * 60_000))),
      a.lastSignIn ? day(a.lastSignIn) : 'none on record',
      String(a.datasets),
      (a.bytes / 1024 / 1024).toFixed(1),
      String(a.charts),
      String(a.published),
      a.signsInWith.join(', '),
    ]),
  ];
  const widths = rows[0]!.map((_, i) => Math.max(...rows.map((r) => r[i]!.length)));
  return rows.map((r) => r.map((cell, i) => cell.padEnd(widths[i]!)).join('  ').trimEnd()).join('\n');
}

const USAGE = 'Usage: npm run unconfirmed                                  lists them, and changes nothing\n'
  + '       npm run unconfirmed -- --delete <address> [<address>...]  deletes those, after you confirm';

/** The command, with its input and output handed in. */
export async function unconfirmedCommand(
  db: Db, args: string[], print: (line: string) => void, ask: (question: string) => Promise<string>,
): Promise<number> {
  if (args.length && (args[0] !== '--delete' || args.length === 1)) {
    print(USAGE);
    return 1;
  }
  const accounts = await listUnconfirmed(db);
  if (!args.length) {
    print(describeAccounts(accounts));
    print(`\n${accounts.length} unconfirmed. Nothing was changed. To delete some: npm run unconfirmed -- --delete <address>...`);
    return 0;
  }
  const named = [...new Set(args.slice(1).map((a) => a.trim().toLowerCase()))];
  const chosen = accounts.filter((a) => named.includes(a.email));
  const unknown = named.filter((email) => !chosen.some((a) => a.email === email));
  if (unknown.length) {
    print(`Not an unconfirmed account: ${unknown.join(', ')}. Nothing was deleted.`);
    return 1;
  }
  print(describeAccounts(chosen));
  const [which, them] = chosen.length === 1 ? ['this account', 'it'] : ['these accounts', 'them'];
  const expected = `delete ${chosen.length}`;
  const answer = await ask(`\nThis deletes ${which} and everything in ${them}, for good. Type "${expected}" to do it: `);
  if (answer.trim() !== expected) {
    print('Nothing was deleted.');
    return 1;
  }
  let failed = 0;
  for (const account of chosen) {
    try {
      print((await deleteUnconfirmed(db, account.id)) ? `Deleted ${account.email}` : `Left alone, confirmed or gone meanwhile: ${account.email}`);
    } catch (error) {
      failed++;
      const code = (error as { code?: string }).code;
      print(`Could not delete ${account.email}${code ? ` (database error ${code})` : ''}. Run the command again for it.`);
    }
  }
  return failed ? 1 : 0;
}
