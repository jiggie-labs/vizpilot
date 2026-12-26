/** Deleting an account's rows: the one way, for the account page and for `npm run unconfirmed`. */
import { noteRemoval } from '../agents/removals';
import type { Queryable } from '../db';

/**
 * Only rows that are this person's. Everything that hangs off them goes with them: steps, chats, published links, sessions,
 * reset links, confirmation links, sign-in links and import records. What the agent service keeps is in its own database: it
 * is noted here and removed there, by the running app. `tx` must be a transaction that has locked the user.
 */
export async function deleteRows(tx: Queryable, userId: string): Promise<void> {
  // The release before didn't say whose these were. After ten minutes their runs are long over, whoever's they are.
  await tx.query(`DELETE FROM tool_calls WHERE user_id = $1 OR (user_id IS NULL AND created_at < now() - interval '10 minutes')`, [userId]);
  await tx.query('DELETE FROM visualizations WHERE owner_id = $1', [userId]);
  await tx.query('DELETE FROM datasets WHERE owner_id = $1', [userId]);
  await tx.query('DELETE FROM users WHERE id = $1', [userId]);
  // The agent service's own records of them. An account is its own company there.
  await noteRemoval(tx, { orgId: userId });
}
