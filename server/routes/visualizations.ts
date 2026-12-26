import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import type { Visualization } from '../../shared/api';
import { defaultState, getChartSpec, parseActions, recommendCharts } from 'vizkit';
import { MAX_VISUALIZATIONS } from '../../shared/parse';
import { cleanMessage, runChat } from '../agents/chat';
import { audit } from '../audit';
import { requireUser, sessionId } from '../auth/sessions';
import { findDataset } from '../datasets/store';
import { lockUser, type DbRow, type Queryable } from '../db';
import { emitChanged, onChanged } from '../events';
import { badRequest, HttpError, unauthorized } from '../http/errors';
import { addressKey, limiters } from '../http/security';
import { once } from '../imports';
import { appendStep, bumpRev, findOwnViz, findViz, fullViz, insertStep, listVisualizations, setHead } from '../viz/store';
import { checkMayPublish, drawForPublic, publish, unpublish } from '../viz/publish';
import { browserChart, restoreChart, vizName as name } from '../viz/restore';
import type { Services } from './shared';

const HEARTBEAT_MS = 25_000;
/** Open live-update streams for one account. Each holds one of the server's few request slots. */
const MAX_STREAMS = 8;

const rev = z.number().int();
const imported = browserChart.extend({ clientId: z.string().min(1).max(100) });

export function visualizationRoutes(services: Services) {
  const { db } = services;
  const router = Router();
  const limit = limiters(services);
  const streams = new Map<string, number>();
  const signedIn = requireUser(db);
  const base = '/api/visualizations';
  const id = (req: { params: Record<string, unknown> }) => String(req.params.id);

  /** `q` must be a transaction, so that requests sent together can't get past the limit. */
  async function checkRoom(q: Queryable, userId: string) {
    await lockUser(q, userId);
    const [row] = await q.query('SELECT count(*) AS n FROM visualizations WHERE owner_id = $1', [userId]);
    if (Number(row!.n) >= MAX_VISUALIZATIONS) {
      throw new HttpError(409, 'limit', `You can keep at most ${MAX_VISUALIZATIONS} visualizations. Delete one first.`);
    }
  }

  /** A change based on an older copy gets the current one back. */
  async function checkRev(viz: DbRow, given: number, userId: string, q: Queryable) {
    if (viz.rev !== given) {
      throw new HttpError(409, 'stale', 'This visualization changed somewhere else. It has been reloaded.', {
        visualization: await fullViz(q, viz.id, userId),
      });
    }
  }

  router.get(base, signedIn, async (req, res) => {
    res.json({ visualizations: await listVisualizations(db, req.user!.id) });
  });

  router.post(base, signedIn, async (req, res) => {
    const body = z.object({ datasetId: z.string().max(100), chartType: z.string().max(50).optional(), name: name.optional() }).parse(req.body);
    const userId = req.user!.id;
    const dataset = await findDataset(db, body.datasetId, userId);
    const chartType = body.chartType ?? recommendCharts(dataset.profile)[0]?.chartType ?? 'bar';
    const spec = getChartSpec(chartType);
    const state = defaultState(chartType, dataset.profile);
    const vizId = randomUUID();
    const visualization = await db.transaction(async (tx) => {
      await checkRoom(tx, userId);
      await tx.query(
        'INSERT INTO visualizations (id, owner_id, dataset_id, name, chart_type) VALUES ($1,$2,$3,$4,$5)',
        [vizId, userId, dataset.id, body.name ?? `${spec.name} of ${dataset.name}`.slice(0, 120), chartType],
      );
      await insertStep(tx, vizId, 0, state, `Started as a ${spec.name.toLowerCase()}`, 'user', []);
      return fullViz(tx, vizId, userId);
    });
    res.json({ visualization });
  });

  router.post(`${base}/import`, signedIn, limit('import', 400, 10 * 60_000, { key: (req) => req.user!.id }), async (req, res) => {
    const body = imported.parse(req.body);
    const userId = req.user!.id;
    const vizId = await db.transaction(async (tx) => {
      // Before `once` writes anything that points at the account.
      await lockUser(tx, userId);
      return once(tx, userId, body.clientId, 'visualizations', async (newId) => {
        await checkRoom(tx, userId);
        await restoreChart(tx, userId, newId, body);
      }, randomUUID());
    });
    res.json({ visualization: await fullViz(db, vizId, userId) });
  });

  router.get(`${base}/:id`, signedIn, async (req, res) => {
    res.json({ visualization: await fullViz(db, id(req), req.user!.id) });
  });

  router.patch(`${base}/:id`, signedIn, async (req, res) => {
    const body = z.object({ name }).parse(req.body);
    const userId = req.user!.id;
    const { visualization, newRev } = await db.transaction(async (tx) => {
      const viz = await findOwnViz(tx, id(req), userId, true);
      const [row] = await tx.query('UPDATE visualizations SET name = $2, rev = rev + 1, updated_at = now() WHERE id = $1 RETURNING rev', [viz.id, body.name]);
      return { visualization: await fullViz(tx, viz.id, userId), newRev: row!.rev as number };
    });
    emitChanged(id(req), newRev);
    res.json({ visualization });
  });

  router.delete(`${base}/:id`, signedIn, async (req, res) => {
    const viz = await findOwnViz(db, id(req), req.user!.id);
    await db.query('DELETE FROM visualizations WHERE id = $1 AND owner_id = $2', [viz.id, req.user!.id]);
    emitChanged(viz.id, viz.rev + 1);
    await audit(db, req.user!.id, 'visualization_deleted');
    res.json({ ok: true });
  });

  router.post(`${base}/:id/copy`, signedIn, async (req, res) => {
    const body = z.object({ name: name.optional() }).parse(req.body ?? {});
    const userId = req.user!.id;
    const copyId = randomUUID();
    const visualization = await db.transaction(async (tx): Promise<Visualization> => {
      // The account before the chart, which is the order that deleting the account takes them in.
      await checkRoom(tx, userId);
      const source = await findViz(tx, id(req), userId, true);
      const copyName = body.name ?? (source.owner_id === null ? source.name : `Copy of ${source.name}`).slice(0, 120);
      await tx.query(
        `INSERT INTO visualizations (id, owner_id, dataset_id, name, description, chart_type, head)
         VALUES ($1,$2,$3,$4,$5,$6,$7)`,
        [copyId, userId, source.dataset_id, copyName, source.description, source.chart_type, source.head],
      );
      await tx.query(
        `INSERT INTO steps (viz_id, idx, state, summary, by, actions, created_at)
         SELECT $2, idx, state, summary, by, actions, created_at FROM steps WHERE viz_id = $1`,
        [source.id, copyId],
      );
      const messages = await tx.query('SELECT * FROM chat_messages WHERE viz_id = $1 ORDER BY seq', [source.id]);
      for (const m of messages) {
        await tx.query(
          'INSERT INTO chat_messages (id, viz_id, role, content, steps, steps_discarded, created_at) VALUES ($1,$2,$3,$4,$5,$6,$7)',
          [randomUUID(), copyId, m.role, m.content, JSON.stringify(m.steps), m.steps_discarded, m.created_at],
        );
      }
      return fullViz(tx, copyId, userId);
    });
    res.json({ visualization });
  });

  router.post(`${base}/:id/actions`, signedIn, limit('actions', 240, 60_000, { key: (req) => req.user!.id }), async (req, res) => {
    const body = z.object({ rev, actions: z.array(z.unknown()).min(1).max(20) }).parse(req.body);
    const actions = parseActions(body.actions);
    const userId = req.user!.id;
    const { visualization, newRev } = await db.transaction(async (tx) => {
      const viz = await findOwnViz(tx, id(req), userId, true);
      await checkRev(viz, body.rev, userId, tx);
      const step = await appendStep(tx, viz, userId, actions, 'user');
      return { visualization: await fullViz(tx, viz.id, userId), newRev: step.rev };
    });
    emitChanged(id(req), newRev);
    res.json({ visualization });
  });

  router.post(`${base}/:id/head`, signedIn, async (req, res) => {
    const body = z.object({ rev, head: z.number().int().min(0) }).parse(req.body);
    const userId = req.user!.id;
    const { visualization, newRev } = await db.transaction(async (tx) => {
      const viz = await findOwnViz(tx, id(req), userId, true);
      await checkRev(viz, body.rev, userId, tx);
      const [step] = await tx.query('SELECT state FROM steps WHERE viz_id = $1 AND idx = $2', [viz.id, body.head]);
      if (!step) throw badRequest('There is no such step.');
      const newRev = await setHead(tx, viz.id, body.head, step.state);
      return { visualization: await fullViz(tx, viz.id, userId), newRev };
    });
    emitChanged(id(req), newRev);
    res.json({ visualization });
  });

  router.post(`${base}/:id/chat`, signedIn, limit('chat', 20, 60_000, { key: (req) => req.user!.id }), async (req, res) => {
    const body = z.object({ rev, message: z.string().max(2000) }).parse(req.body);
    const message = cleanMessage(body.message);
    const userId = req.user!.id;
    const viz = await findOwnViz(db, id(req), userId);
    await checkRev(viz, body.rev, userId, db);
    res.json(await runChat(services, userId, viz.id, message, { address: addressKey(req) }));
  });

  router.delete(`${base}/:id/chat`, signedIn, async (req, res) => {
    const userId = req.user!.id;
    const { visualization, newRev } = await db.transaction(async (tx) => {
      const viz = await findOwnViz(tx, id(req), userId, true);
      await tx.query('DELETE FROM chat_messages WHERE viz_id = $1', [viz.id]);
      const [row] = await tx.query('UPDATE visualizations SET rev = rev + 1, updated_at = now() WHERE id = $1 RETURNING rev', [viz.id]);
      return { visualization: await fullViz(tx, viz.id, userId), newRev: row!.rev as number };
    });
    emitChanged(id(req), newRev);
    res.json({ visualization });
  });

  /** Publishing and unpublishing. `rev` makes sure that what goes public is what the owner is looking at. */
  async function setPublic(vizId: string, userId: string, given: number | null, session: string) {
    let drawn: Awaited<ReturnType<typeof drawForPublic>> | undefined;
    if (given !== null) {
      const viz = await findOwnViz(db, vizId, userId);
      await checkMayPublish(db, services.config, userId);
      await checkRev(viz, given, userId, db);
      drawn = await drawForPublic(db, viz, userId);
    }
    const { visualization, newRev } = await db.transaction(async (tx) => {
      const viz = await findOwnViz(tx, vizId, userId, true);
      if (given === null) await unpublish(tx, viz.id);
      else {
        // Again, with the chart locked: every change to it, the dataset included, moves `rev` on.
        await checkRev(viz, given, userId, tx);
        await publish(drawn!, services.config, tx, viz, userId);
        // Looked at after `publish` has seen the address confirmed. A password reset confirms it and ends the sessions at
        // once, so a request that came in just before must not publish on the strength of it.
        const still = await tx.query('SELECT 1 AS ok FROM sessions WHERE id = $1', [session]);
        if (!still.length) throw unauthorized();
      }
      const newRev = await bumpRev(tx, viz.id);
      return { visualization: await fullViz(tx, viz.id, userId), newRev };
    });
    emitChanged(vizId, newRev);
    await audit(db, userId, given === null ? 'unpublished' : 'published');
    return visualization;
  }

  router.post(`${base}/:id/publish`, signedIn, limit('publish', 30, 60_000, { key: (req) => req.user!.id }), async (req, res) => {
    const body = z.object({ rev }).parse(req.body);
    res.json({ visualization: await setPublic(id(req), req.user!.id, body.rev, sessionId(req)!) });
  });

  // Needs no rev: making a chart private must never be refused.
  router.delete(`${base}/:id/publish`, signedIn, async (req, res) => {
    res.json({ visualization: await setPublic(id(req), req.user!.id, null, sessionId(req)!) });
  });

  router.get(`${base}/:id/events`, signedIn, async (req, res) => {
    const userId = req.user!.id;
    const viz = await findViz(db, id(req), userId);
    const open = streams.get(userId) ?? 0;
    if (open >= MAX_STREAMS) throw new HttpError(429, 'too_many', 'Too many open tabs. Close one and try again.');
    // Closed while we looked: 'close' has already happened and would never give the place back.
    if (req.socket.destroyed) return;
    streams.set(userId, open + 1);
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-store',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    res.write(': connected\n\n');
    const off = onChanged(viz.id, (changed) => res.write(`event: changed\ndata: ${JSON.stringify({ rev: changed })}\n\n`));
    const heartbeat = setInterval(() => res.write(': beat\n\n'), HEARTBEAT_MS);
    res.on('close', () => {
      clearInterval(heartbeat);
      off();
      const left = (streams.get(userId) ?? 1) - 1;
      if (left) streams.set(userId, left);
      else streams.delete(userId);
    });
  });

  return router;
}
