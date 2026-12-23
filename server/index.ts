import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from './app';
import { loadConfig } from './config';
import { createDb } from './db';
import { migrate } from './db/migrate';
import { seed } from './seed';

const config = loadConfig();
const db = await createDb(process.env.DATABASE_URL);
await migrate(db);
await seed(db);

// dist/web sits beside the bundle (dist/server), or under the project when run from source.
const here = path.dirname(fileURLToPath(import.meta.url));
const webDir = path.resolve(here, path.basename(path.dirname(here)) === 'dist' ? '../web' : '../dist/web');

if (config.production && !config.appUrl) console.warn('APP_URL is not set: OAuth and password reset are off.');
if (config.production && !process.env.DATABASE_URL) console.warn('DATABASE_URL is not set: everything is lost at a restart.');

const host = process.env.HOST || '0.0.0.0';
const port = Number(process.env.PORT) || 8080;
const server = createApp({ db, config, webDir }).listen(port, host, (error?: Error) => {
  if (error) throw error;
  console.log(`VizPilot listening on ${port} (${db.kind} storage, ${config.agents ? 'agent service' : 'built-in assistant'})`);
});

let stopping = false;
async function shutdown() {
  if (stopping) return;
  stopping = true;
  // Cloud Run allows ten seconds after SIGTERM.
  setTimeout(() => process.exit(1), 9000).unref();
  server.close(async () => {
    await db.close();
    process.exit(0);
  });
  server.closeIdleConnections();
  // Event streams never end by themselves.
  setTimeout(() => server.closeAllConnections(), 5000).unref();
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
