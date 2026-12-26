import { existsSync } from 'node:fs';
import path from 'node:path';
import express from 'express';
import { CHART_SPECS } from 'vizkit';
import type { AgentProvider } from './agents/provider';
import { Removals } from './agents/removals';
import { AgentServiceProvider } from './agents/service';
import { loadConfig, type Config } from './config';
import { createReader } from './datasets/reader';
import type { Db } from './db';
import { errorHandler, notFound } from './http/errors';
import { headers, limiters, permissions, requireAppHeader } from './http/security';
import { accountRoutes } from './routes/account';
import { agentToolRoutes } from './routes/agent-tools';
import { authRoutes } from './routes/auth';
import { datasetRoutes } from './routes/datasets';
import { guestChatRoutes } from './routes/guest-chat';
import { publicRoutes } from './routes/public';
import { sampleRoutes } from './routes/samples';
import type { Services } from './routes/shared';
import { visualizationRoutes } from './routes/visualizations';

export interface AppOptions {
  /** Already migrated. */
  db: Db;
  config?: Config;
  agents?: AgentProvider | null;
  /** The built web app, served with a single-page fallback. */
  webDir?: string;
}

export function createApp({ db, config = loadConfig(), agents, webDir }: AppOptions) {
  const services: Services = {
    db, config,
    readFile: createReader(config.reader),
    agents: agents !== undefined ? agents : config.agents ? new AgentServiceProvider(config.agents) : null,
    removals: new Removals(db, config.agents, config.removalSweepMs),
  };
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use(headers(config));
  app.use(permissions);
  // Cloud Run gives this server processor time only while requests are in hand, so what is left over is done during them.
  app.use('/api', (_req, _res, next) => {
    void services.removals.sweep();
    next();
  });

  app.get('/robots.txt', (_req, res) => {
    res.type('text/plain').send('User-agent: *\nDisallow: /\n');
  });

  // Before the header check and the JSON reader: the agent service is no browser, and its pass covers the body as it was sent.
  app.use(agentToolRoutes(services));

  const writes = limiters(services)('writes', 600, 60_000);
  const json = express.json({ limit: '100kb' });
  const bigJson = express.json({ limit: '2mb' });
  app.use(
    '/api',
    (req, res, next) => {
      res.setHeader('Cache-Control', 'no-store');
      if (req.method === 'GET' || req.method === 'HEAD') return next();
      return writes(req, res, next);
    },
    requireAppHeader,
    // A chart brought over from a browser comes with its whole history.
    (req, res, next) => (req.path === '/visualizations/import' ? bigJson : json)(req, res, next),
  );

  app.get('/api/health', async (_req, res) => {
    await db.query('SELECT 1');
    res.json({ ok: true });
  });
  app.get('/api/charts', (_req, res) => {
    res.json({ charts: CHART_SPECS });
  });

  // Routers carry full paths.
  app.use(authRoutes(services));
  app.use(accountRoutes(services));
  app.use(datasetRoutes(services));
  app.use(visualizationRoutes(services));
  app.use(publicRoutes(services));
  app.use(sampleRoutes(services));
  app.use(guestChatRoutes(services));

  app.use('/api', () => {
    throw notFound();
  });

  if (webDir && existsSync(path.join(webDir, 'index.html'))) {
    app.use(express.static(webDir, { index: 'index.html' }));
    app.use((req, res, next) => {
      // A missing asset stays a 404; any other page is the app's to route.
      if (!['GET', 'HEAD'].includes(req.method) || path.extname(req.path)) return next();
      res.sendFile('index.html', { root: webDir });
    });
  }
  app.use(() => {
    throw notFound();
  });

  app.use(errorHandler);
  return app;
}
