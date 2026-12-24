import type { Queryable } from './db';

/**
 * Work brought over from a browser is saved once, however often the browser asks: it may not have heard the first answer.
 * `tx` must be a transaction. Two requests for the same thing wait for each other on the insert.
 */
export async function once(
  tx: Queryable, userId: string, clientId: string, table: 'datasets' | 'visualizations', create: (id: string) => Promise<void>, id: string,
): Promise<string> {
  const [claimed] = await tx.query(
    'INSERT INTO imports (user_id, client_id, target_id) VALUES ($1,$2,$3) ON CONFLICT (user_id, client_id) DO NOTHING RETURNING target_id',
    [userId, clientId, id],
  );
  if (!claimed) {
    const [earlier] = await tx.query('SELECT target_id FROM imports WHERE user_id = $1 AND client_id = $2', [userId, clientId]);
    const [still] = await tx.query(`SELECT id FROM ${table} WHERE id = $1 AND owner_id = $2`, [earlier!.target_id, userId]);
    if (still) return still.id as string;
    // Deleted from the account since, but the browser still has it.
    await tx.query('UPDATE imports SET target_id = $3 WHERE user_id = $1 AND client_id = $2', [userId, clientId, id]);
  }
  await create(id);
  return id;
}
