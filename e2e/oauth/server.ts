/**
 * The app with pretend Google and GitHub, for the browser tests. Only Playwright starts it (playwright.config.ts): nothing
 * the app builds or deploys includes it. Here the providers' answers are made from the `code` the test sends back.
 */
import path from 'node:path';
import { createApp } from '../../server/app';
import { loadConfig } from '../../server/config';
import { createDb } from '../../server/db';
import { migrate } from '../../server/db/migrate';
import { seed } from '../../server/seed';

const URL_HERE = 'http://127.0.0.1:4174';

// `code` is "who~seconds since they signed in~nonce".
globalThis.fetch = async (input, init) => {
  const { host } = new URL(String(input));
  if (host === 'oauth2.googleapis.com') {
    const [sub, age, nonce] = new URLSearchParams(String(init!.body)).get('code')!.split('~');
    const now = Math.floor(Date.now() / 1000);
    const claims = { iss: 'https://accounts.google.com', aud: 'pretend', exp: now + 600, sub, nonce, auth_time: now - Number(age) };
    return Response.json({ access_token: sub, id_token: `x.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.y` });
  }
  if (host === 'openidconnect.googleapis.com') {
    const who = new Headers(init!.headers).get('authorization')!.slice('Bearer '.length);
    return Response.json({ sub: who, email: `${who}@example.com`, email_verified: true, name: 'Test Person' });
  }
  throw new Error(`The browser tests make no outside requests (${host})`);
};

const db = await createDb();
await migrate(db);
await seed(db);
const config = loadConfig({}, { appUrl: URL_HERE, google: { clientId: 'pretend', clientSecret: 'pretend' } });
createApp({ db, config, agents: null, webDir: path.resolve('dist/web') }).listen(4174, '127.0.0.1');
