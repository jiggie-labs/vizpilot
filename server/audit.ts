import type { Queryable } from './db';

export type AuditAction =
  | 'signup' | 'login' | 'login_failed' | 'logout' | 'password_reset_requested' | 'password_reset' | 'oauth_login' | 'oauth_refused' | 'recheck_confirmed' | 'recheck_refused' | 'email_confirmed'
  | 'session_revoked' | 'signed_out_everywhere' | 'export' | 'account_deleted' | 'dataset_uploaded' | 'dataset_deleted'
  | 'visualization_deleted' | 'published' | 'unpublished';

const KEEP = '365 days';
let cleaned = 0;

/**
 * An account id (or nothing), a fixed word and the time. Never names, email addresses, IP addresses or anything a person typed.
 * Never fails the request it describes.
 */
export async function audit(q: Queryable, userId: string | null, action: AuditAction): Promise<void> {
  try {
    await q.query('INSERT INTO audit_log (user_id, action) VALUES ($1,$2)', [userId, action]);
    if (Date.now() - cleaned > 60 * 60_000) {
      cleaned = Date.now();
      await q.query(`DELETE FROM audit_log WHERE at < now() - interval '${KEEP}'`);
    }
  } catch (error) {
    console.warn(`The audit log could not be written: ${error instanceof Error ? error.name : 'error'}`);
  }
}
