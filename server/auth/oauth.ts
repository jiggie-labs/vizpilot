import type { Config, OAuthClient } from '../config';

export type Provider = 'google' | 'github';

export interface OAuthProfile {
  providerUserId: string;
  /** Lower case. Null if the provider has no verified address. */
  email: string | null;
  name: string;
}

const AUTHORIZE = { google: 'https://accounts.google.com/o/oauth2/v2/auth', github: 'https://github.com/login/oauth/authorize' };
const TOKEN = { google: 'https://oauth2.googleapis.com/token', github: 'https://github.com/login/oauth/access_token' };
const SCOPE = { google: 'openid email profile', github: 'read:user user:email' };

/** The provider's client, if it is switched on here, and where the provider sends people back to. */
export function clientFor(config: Config, provider: Provider) {
  const client = config[provider];
  return { client: client && config.appUrl ? client : null, redirectUri: `${config.appUrl}/api/auth/oauth/${provider}/callback` };
}

export function authorizeUrl(
  provider: Provider, client: OAuthClient, redirectUri: string, state: string, extra: Record<string, string> = {},
): string {
  const url = new URL(AUTHORIZE[provider]);
  url.search = new URLSearchParams({
    client_id: client.clientId, redirect_uri: redirectUri, response_type: 'code', scope: SCOPE[provider], state, ...extra,
  }).toString();
  return url.href;
}

async function json(url: string, init: RequestInit): Promise<any> {
  const response = await fetch(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(10_000) });
  if (!response.ok) throw new Error(`${new URL(url).host} answered ${response.status}`);
  // A parser's message quotes what it was reading, which may be a token, and these messages are logged.
  return response.json().catch(() => {
    throw new Error(`${new URL(url).host} sent an answer that couldn't be read`);
  });
}

/** Trades the code for tokens, over TLS straight from the provider. */
async function tokens(
  provider: Provider, client: OAuthClient, redirectUri: string, code: string, extra: Record<string, string> = {},
): Promise<{ access_token: string; id_token?: unknown }> {
  const token = await json(TOKEN[provider], {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: client.clientId, client_secret: client.clientSecret, code, redirect_uri: redirectUri, grant_type: 'authorization_code', ...extra,
    }).toString(),
  });
  if (typeof token.access_token !== 'string') throw new Error('no access token');
  return token;
}

const bearer = (token: string) => ({ Authorization: `Bearer ${token}`, Accept: 'application/json', 'User-Agent': 'vizpilot' });

export async function fetchProfile(provider: Provider, client: OAuthClient, redirectUri: string, code: string): Promise<OAuthProfile> {
  const headers = bearer((await tokens(provider, client, redirectUri, code)).access_token);
  if (provider === 'google') {
    const me = await json('https://openidconnect.googleapis.com/v1/userinfo', { headers });
    if (!me.sub) throw new Error('no user id');
    const email = me.email_verified === true || me.email_verified === 'true' ? String(me.email ?? '').toLowerCase() : '';
    return { providerUserId: String(me.sub), email: email || null, name: String(me.name || email.split('@')[0] || 'User') };
  }
  const me = await json('https://api.github.com/user', { headers });
  if (!me.id) throw new Error('no user id');
  const emails: { email: string; primary: boolean; verified: boolean }[] = await json('https://api.github.com/user/emails', { headers });
  const primary = emails.find((e) => e.primary && e.verified);
  return { providerUserId: String(me.id), email: primary?.email.toLowerCase() ?? null, name: String(me.name || me.login || 'User') };
}

/** Who just came back from the provider, for confirming a signed-in person. Nothing is read but which account it is. */
export interface Proof {
  providerUserId: string;
  /** When the person last signed in to the provider, in seconds. Null: it didn't say. Only Google can. */
  authTime: number | null;
}

function idClaims(idToken: string): Record<string, unknown> {
  try {
    return Object(JSON.parse(Buffer.from(idToken.split('.')[1] ?? '', 'base64url').toString('utf8')));
  } catch {
    // Not the parser's message: it quotes the token, and this is logged.
    throw new Error('the ID token could not be read');
  }
}

/**
 * For Google this is read from the ID token. Its signature isn't checked, which Google says is safe for a token that came
 * directly from its token endpoint. Its issuer, audience, expiry and nonce are.
 */
export async function fetchProof(
  provider: Provider, client: OAuthClient, redirectUri: string, code: string, { verifier, nonce }: { verifier: string; nonce: string },
): Promise<Proof> {
  const token = await tokens(provider, client, redirectUri, code, { code_verifier: verifier });
  if (provider === 'github') {
    const me = await json('https://api.github.com/user', { headers: bearer(token.access_token) });
    if (!me.id) throw new Error('no user id');
    return { providerUserId: String(me.id), authTime: null };
  }
  if (typeof token.id_token !== 'string') throw new Error('no ID token');
  const claims = idClaims(token.id_token);
  if (!['https://accounts.google.com', 'accounts.google.com'].includes(String(claims.iss))) throw new Error('wrong issuer');
  if (claims.aud !== client.clientId) throw new Error('wrong audience');
  if (!(Number(claims.exp) * 1000 > Date.now())) throw new Error('the ID token has expired');
  if (claims.nonce !== nonce) throw new Error('wrong nonce');
  if (typeof claims.sub !== 'string' || !claims.sub) throw new Error('no user id');
  return { providerUserId: claims.sub, authTime: typeof claims.auth_time === 'number' ? claims.auth_time : null };
}
