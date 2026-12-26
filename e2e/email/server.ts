/**
 * The app with email set up and a pretend mail service, for the browser tests. Only Playwright starts it
 * (playwright.config.ts). What would have been sent is kept here and read at /test/mail.
 */
import path from 'node:path';
import express from 'express';
import { createApp } from '../../server/app';
import { loadConfig } from '../../server/config';
import { createDb } from '../../server/db';
import { migrate } from '../../server/db/migrate';
import { seed } from '../../server/seed';

const URL_HERE = 'http://127.0.0.1:4175';

const mails: { to: string; text: string }[] = [];
globalThis.fetch = async (input, init) => {
  if (String(input) !== 'https://api.resend.com/emails') throw new Error('The browser tests make no outside requests');
  const { to, text } = JSON.parse(String(init!.body));
  mails.push({ to: to[0], text });
  return Response.json({ id: 'pretend' });
};

const db = await createDb();
await migrate(db);
await seed(db);
const config = loadConfig({}, { appUrl: URL_HERE, email: { apiKey: 'pretend', from: 'VizPilot <no-reply@example.com>' } });
const outer = express();
outer.get('/test/mail', (req, res) => void res.json(mails.filter((m) => m.to === req.query.to)));
outer.use(createApp({ db, config, agents: null, webDir: path.resolve('dist/web') }));
outer.listen(4175, '127.0.0.1');
