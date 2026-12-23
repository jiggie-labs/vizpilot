import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

/** What a checked pass says. The user comes from here, never from a tool's arguments, which the model wrote. */
export interface Pass {
  orgId: string;
  userId: string;
  runId: string;
  /** The same for the same change in the same run. */
  key: string | null;
}

const decode = (part: string): any => JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));
/** Allows for clocks that differ a little. */
const LEEWAY_SECONDS = 10;
const LONGEST_SECONDS = 120;

/**
 * Checks the signed, short-lived pass that the agent service sends with each tool call. Null: refuse the call.
 * The pass is good for one tool and one body, so a pass that leaks cannot be used for another question.
 */
export function checkPass(
  header: string | undefined,
  { key, client, tool, body, now = Date.now() }: { key: string; client: string; tool: string; body: Buffer; now?: number },
): Pass | null {
  const token = /^Bearer ([\w-]+\.[\w-]+\.[\w-]+)$/.exec(header ?? '')?.[1];
  if (!token) return null;
  const [head, payload, signature] = token.split('.') as [string, string, string];
  try {
    // Before the signature: "none" or another algorithm must never be tried.
    if (decode(head).alg !== 'HS256') return null;
    const expected = createHmac('sha256', key).update(`${head}.${payload}`).digest();
    const given = Buffer.from(signature, 'base64url');
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
    const claims = decode(payload);
    const seconds = now / 1000;
    const fresh =
      typeof claims.exp === 'number' && typeof claims.iat === 'number' &&
      claims.exp > seconds - LEEWAY_SECONDS && claims.iat < seconds + LEEWAY_SECONDS && claims.exp - claims.iat <= LONGEST_SECONDS;
    if (!fresh || claims.iss !== 'agent-service' || claims.aud !== client || claims.tool !== tool) return null;
    if (claims.body_sha256 !== createHash('sha256').update(body).digest('hex')) return null;
    if (![claims.org, claims.sub, claims.run].every((v) => typeof v === 'string' && v)) return null;
    return { orgId: claims.org, userId: claims.sub, runId: claims.run, key: typeof claims.key === 'string' ? claims.key : null };
  } catch {
    return null;
  }
}
