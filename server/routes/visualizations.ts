import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import type { Visualization } from '../../shared/api';
import { applyActions, defaultState, getChartSpec, parseActions, recommendCharts } from 'vizkit';
import { MAX_VISUALIZATIONS } from '../../shared/parse';
import { runChat } from '../agents/chat';
import { requireUser } from '../auth/sessions';
import { findDataset } from '../datasets/store';
import type { DbRow, Queryable } from '../db';
import { emitChanged, onChanged } from '../events';
import { badRequest, HttpError } from '../http/errors';
import { limiter } from '../http/security';
import { once } from '../imports';
import { appendStep, bumpRev, findOwnViz, findViz, fullViz, insertStep, listVisualizations, setHead } from '../viz/store';
import { publish, unpublish } from '../viz/publish';
import type { Services } from './shared';

const HEARTBEAT_MS = 25_000;

const name = z.string().trim().min(1).max(120).refine((s) => !s.includes('\u0000'), 'has characters that can’t be used');
const rev = z.number().int();

/** A chart made without an account. Only what was done is taken: the states are worked out again here. */
const imported = z.object({
  clientId: z.string().min(1).max(100),
  datasetId: z.string().max(100),
  name,
  chartType: z.string().max(50),
  head: z.number().int().min(0),
  steps: z.array(z.object({ by: z.enum(['user', 'agent']), actions: z.array(z.unknown()).min(1).max(20) })).max(1000),
  /** The example it was copied from, for its description and conversation. */
  exampleId: z.string().max(100).nullable(),
  keepChat: z.boolean(),
  /** How many of the example's steps are still in the history. Later ones were dropped. */
  keptSteps: z.number().int().min(0),
});

export function visualizationRoutes(services: Services) {
  const { db } = services;
  const router = Router();
  const signedIn = requireUser(db);
  const base = '/api/visualizations';
  const id = (req: { params: Record<string, unknown> }) => String(req.params.id);

  async function checkRoom(q: Queryable, userId: string) {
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
    await checkRoom(db, userId);
    const dataset = await findDataset(db, body.datasetId, userId);
    const chartType = body.chartType ?? recommendCharts(dataset.profile)[0]?.chartType ?? 'bar';
    const spec = getChartSpec(chartType);
    const state = defaultState(chartType, dataset.profile);
    const vizId = randomUUID();
    const visualization = await db.transaction(async (tx) => {
      await tx.query(
        'INSERT INTO visualizations (id, owner_id, dataset_id, name, chart_type) VALUES ($1,$2,$3,$4,$5)',
        [vizId, userId, dataset.id, body.name ?? `${spec.name} of ${dataset.name}`.slice(0, 120), chartType],
      );
      await insertStep(tx, vizId, 0, state, `Started as a ${spec.name.toLowerCase()}`, 'user', []);
      return fullViz(tx, vizId, userId);
    });
    res.json({ visualization });
  });

  router.post(`${base}/import`, signedIn, limiter(400, 10 * 60_000, { key: (req) => req.user!.id }), async (req, res) => {
    const body = imported.parse(req.body);
    const userId = req.user!.id;
    if (body.head > body.steps.length) throw badRequest('There is no such step.');
    const spec = getChartSpec(body.chartType);
    const vizId = await db.transaction((tx) => once(tx, userId, body.clientId, 'visualizations', async (newId) => {
      await checkRoom(tx, userId);
      const dataset = await findDataset(tx, body.datasetId, userId);
      let state = defaultState(body.chartType, dataset.profile);
      const [example] = await tx.query('SELECT id, description FROM visualizations WHERE id = $1 AND owner_id IS NULL', [body.exampleId ?? '']);
      await tx.query(
        'INSERT INTO visualizations (id, owner_id, dataset_id, name, description, chart_type) VALUES ($1,$2,$3,$4,$5,$6)',
        [newId, userId, dataset.id, body.name, example?.description ?? '', body.chartType],
      );
      await insertStep(tx, newId, 0, state, `Started as a ${spec.name.toLowerCase()}`, 'user', []);
      let head = state;
      for (const [i, step] of body.steps.entries()) {
        const actions = parseActions(step.actions);
        const result = applyActions(state, actions, dataset.profile);
        state = result.state;
        await insertStep(tx, newId, i + 1, state, result.summary, step.by, actions);
        if (i + 1 === body.head) head = state;
      }
      await tx.query('UPDATE visualizations SET head = $2, chart_type = $3 WHERE id = $1', [newId, body.head, head.chartType]);
      if (example && body.keepChat) {
        for (const m of await tx.query('SELECT * FROM chat_messages WHERE viz_id = $1 ORDER BY seq', [example.id])) {
          const dropped = m.steps_discarded || (m.steps as number[]).some((s) => s > body.keptSteps);
          await tx.query(
            'INSERT INTO chat_messages (id, viz_id, role, content, steps, steps_discarded, created_at) VALUES ($1,$2,$3,$4,$5,$6,$7)',
            [randomUUID(), newId, m.role, m.content, JSON.stringify(m.steps), dropped, m.created_at],
          );
        }
      }
    }, randomUUID()));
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
    res.json({ ok: true });
  });

  router.post(`${base}/:id/copy`, signedIn, async (req, res) => {
    const body = z.object({ name: name.optional() }).parse(req.body ?? {});
    const userId = req.user!.id;
    const copyId = randomUUID();
    const visualization = await db.transaction(async (tx): Promise<Visualization> => {
      const source = await findViz(tx, id(req), userId, true);
      await checkRoom(tx, userId);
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

  router.post(`${base}/:id/actions`, signedIn, limiter(240, 60_000, { key: (req) => req.user!.id }), async (req, res) => {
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

  router.post(`${base}/:id/chat`, signedIn, limiter(20, 60_000, { key: (req) => req.user!.id }), async (req, res) => {
    const body = z.object({ rev, message: z.string().max(2000) }).parse(req.body);
    // Control characters are refused by the database and by the agent service.
    const message = body.message.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]|[\uD800-\uDFFF]/gu, '').trim();
    if (!message) throw badRequest('Type a message.');
    const userId = req.user!.id;
    const viz = await findOwnViz(db, id(req), userId);
    await checkRev(viz, body.rev, userId, db);
    res.json(await runChat(services, userId, viz.id, message));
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
  async function setPublic(vizId: string, userId: string, given: number | null) {
    const { visualization, newRev } = await db.transaction(async (tx) => {
      const viz = await findOwnViz(tx, vizId, userId, true);
      if (given === null) await unpublish(tx, viz.id);
      else {
        await checkRev(viz, given, userId, tx);
        await publish(db, tx, viz, userId);
      }
      const newRev = await bumpRev(tx, viz.id);
      return { visualization: await fullViz(tx, viz.id, userId), newRev };
    });
    emitChanged(vizId, newRev);
    return visualization;
  }

  router.post(`${base}/:id/publish`, signedIn, limiter(30, 60_000, { key: (req) => req.user!.id }), async (req, res) => {
    const body = z.object({ rev }).parse(req.body);
    res.json({ visualization: await setPublic(id(req), req.user!.id, body.rev) });
  });

  // Needs no rev: making a chart private must never be refused.
  router.delete(`${base}/:id/publish`, signedIn, async (req, res) => {
    res.json({ visualization: await setPublic(id(req), req.user!.id, null) });
  });

  router.get(`${base}/:id/events`, signedIn, async (req, res) => {
    const viz = await findViz(db, id(req), req.user!.id);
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
    });
  });

  return router;
}
