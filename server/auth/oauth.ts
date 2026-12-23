import type { OAuthClient } from '../config';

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

export function authorizeUrl(provider: Provider, client: OAuthClient, redirectUri: string, state: string): string {
  const url = new URL(AUTHORIZE[provider]);
  url.search = new URLSearchParams({
    client_id: client.clientId, redirect_uri: redirectUri, response_type: 'code', scope: SCOPE[provider], state,
  }).toString();
  return url.href;
}

async function json(url: string, init: RequestInit): Promise<any> {
  const response = await fetch(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(10_000) });
  if (!response.ok) throw new Error(`${new URL(url).host} answered ${response.status}`);
  return response.json();
}

export async function fetchProfile(provider: Provider, client: OAuthClient, redirectUri: string, code: string): Promise<OAuthProfile> {
  const token = await json(TOKEN[provider], {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: client.clientId, client_secret: client.clientSecret, code, redirect_uri: redirectUri, grant_type: 'authorization_code',
    }).toString(),
  });
  if (typeof token.access_token !== 'string') throw new Error('no access token');
  const headers = { Authorization: `Bearer ${token.access_token}`, Accept: 'application/json', 'User-Agent': 'vizpilot' };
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
