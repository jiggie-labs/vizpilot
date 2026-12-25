/**
 * A fresh sign-in with a provider, before deleting an account that has no password. It is bound to one session of one
 * account, is good for that one purpose, works once, and runs out. It never signs anyone in, or creates or links an
 * account. What it proves differs by provider: see docs/design.md.
 */
import { createHash } from 'node:crypto';
import type { RecheckResult } from '../../shared/api';
import type { OAuthClient } from '../config';
import type { Db, Queryable } from '../db';
import { authorizeUrl, fetchProof, type Proof, type Provider } from './oauth';
import { newToken, sha256 } from './sessions';

/** How long there is to come back from the provider. */
const PENDING_MS = 10 * 60_000;
/** How long a confirmation is good for, and how old Google's own sign-in may be. */
const FRESH_MS = 5 * 60_000;
/** Google's clock may run a little ahead of ours. */
const SKEW_MS = 60_000;

/** Tells the callback, which sign-in shares, what a `state` is for. */
export const RECHECK_STATE = 'delete.';

export interface Session {
  sessionId: string;
  userId: string;
}

/** Returns where to send the person. One check a session: starting again ends the last one. */
export async function startCheck(db: Db, who: Session, provider: Provider, client: OAuthClient, redirectUri: string): Promise<string> {
  const state = `${RECHECK_STATE}${newToken()}`;
  const [nonce, verifier] = [newToken(), newToken()];
  await db.query(
    `INSERT INTO deletion_checks (session_id, user_id, provider, state_hash, nonce, verifier, expires_at) VALUES ($1,$2,$3,$4,$5,$6,$7)
     ON CONFLICT (session_id) DO UPDATE SET user_id = excluded.user_id, provider = excluded.provider, state_hash = excluded.state_hash,
       nonce = excluded.nonce, verifier = excluded.verifier, expires_at = excluded.expires_at, confirmed_at = NULL`,
    [who.sessionId, who.userId, provider, sha256(state), nonce, verifier, new Date(Date.now() + PENDING_MS)],
  );
  return authorizeUrl(provider, client, redirectUri, state, {
    code_challenge: createHash('sha256').update(verifier).digest('base64url'),
    code_challenge_method: 'S256',
    // Stops a provider that is already signed in from sending the person straight back. Neither has a way to ask for the
    // password again.
    prompt: 'select_account',
    ...(provider === 'google'
      ? { scope: 'openid', nonce, claims: JSON.stringify({ id_token: { auth_time: { essential: true } } }) }
      : { scope: 'read:user', allow_signup: 'false' }),
  });
}

export async function finishCheck(
  db: Db,
  who: Session,
  provider: Provider,
  client: OAuthClient,
  redirectUri: string,
  answer: { state: string; code: unknown; error: unknown },
): Promise<RecheckResult> {
  // Used up here, whatever happens next. Another session's state matches nothing, and stays good for its own.
  const [check] = await db.query(
    `UPDATE deletion_checks SET state_hash = NULL WHERE state_hash = $1 AND session_id = $2 AND user_id = $3 AND provider = $4
     RETURNING nonce, verifier, expires_at > now() AS live`,
    [sha256(answer.state), who.sessionId, who.userId, provider],
  );
  if (!check) return 'failed';
  if (!check.live) return 'expired';
  if (answer.error === 'access_denied') return 'cancelled';
  if (typeof answer.code !== 'string' || !answer.code) return 'failed';
  let proof: Proof;
  try {
    proof = await fetchProof(provider, client, redirectUri, answer.code, { verifier: check.verifier, nonce: check.nonce });
  } catch (error) {
    console.warn(`Confirming with ${provider} failed: ${error instanceof Error ? error.message : 'error'}`);
    return 'failed';
  }
  const linked = await db.query('SELECT 1 FROM oauth_accounts WHERE provider = $1 AND provider_user_id = $2 AND user_id = $3', [
    provider, proof.providerUserId, who.userId,
  ]);
  if (!linked.length) return 'wrong_account';
  if (provider === 'google') {
    // Google can't be made to ask again, but it can say when it last did. Without that nothing shows anyone is there.
    if (proof.authTime === null) {
      console.warn('Google sent no auth_time. Turn on "Session age claims" for the OAuth client (docs/design.md).');
      return 'unavailable';
    }
    const age = Date.now() - proof.authTime * 1000;
    if (age > FRESH_MS || age < -SKEW_MS) return 'stale';
  }
  // Nothing, if another check was started for this session meanwhile.
  const confirmed = await db.query(
    'UPDATE deletion_checks SET confirmed_at = now(), expires_at = $1 WHERE session_id = $2 AND nonce = $3 RETURNING 1 AS ok',
    [new Date(Date.now() + FRESH_MS), who.sessionId, check.nonce],
  );
  return confirmed.length ? 'ok' : 'failed';
}

/** For how long this session may still delete the account, if it may. Not a time of day: the browser's clock may be off. */
export async function confirmedSeconds(db: Queryable, who: Session): Promise<number | null> {
  const [row] = await db.query(
    'SELECT expires_at FROM deletion_checks WHERE session_id = $1 AND user_id = $2 AND confirmed_at IS NOT NULL AND expires_at > now()',
    [who.sessionId, who.userId],
  );
  return row ? Math.max(0, Math.floor((new Date(row.expires_at).getTime() - Date.now()) / 1000)) : null;
}

/** Uses the confirmation up. Call it in the transaction that does the deleting. */
export async function useCheck(tx: Queryable, who: Session): Promise<boolean> {
  const used = await tx.query(
    'DELETE FROM deletion_checks WHERE session_id = $1 AND user_id = $2 AND confirmed_at IS NOT NULL AND expires_at > now() RETURNING 1 AS ok',
    [who.sessionId, who.userId],
  );
  return used.length > 0;
}
