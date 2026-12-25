import { Router } from 'express';
import { recommendCharts } from 'vizkit';
import { sendRows } from '../datasets/send';
import { SUMMARY_COLUMNS, toDataset, toSummary } from '../datasets/store';
import { notFound } from '../http/errors';
import { limiters } from '../http/security';
import { fullViz, listVisualizations } from '../viz/store';
import type { Services } from './shared';

/** No user has this id, so the queries below can only find what belongs to nobody: the samples and the examples. */
const NOBODY = '';

/** What someone without an account may read. Nothing here writes, and nothing a user made can be reached. */
export function sampleRoutes(services: Services) {
  const { db } = services;
  const router = Router();
  const limit = limiters(services)('samples', 600, 60_000);
  const base = '/api/samples';

  const sample = async (id: string) => {
    const [row] = await db.query(`SELECT ${SUMMARY_COLUMNS}, profile FROM datasets WHERE id = $1 AND owner_id IS NULL`, [id]);
    if (!row) throw notFound();
    return row;
  };

  router.get(`${base}/datasets`, limit, async (_req, res) => {
    const rows = await db.query(`SELECT ${SUMMARY_COLUMNS} FROM datasets WHERE owner_id IS NULL ORDER BY created_at DESC, name`);
    res.json({ datasets: rows.map(toSummary) });
  });
  router.get(`${base}/datasets/:id`, limit, async (req, res) => {
    const dataset = toDataset(await sample(String(req.params.id)));
    res.json({ dataset, recommendations: recommendCharts(dataset.profile) });
  });
  router.get(`${base}/datasets/:id/rows`, limit, async (req, res) => {
    const found = await sample(String(req.params.id));
    res.setHeader('Cache-Control', 'public, max-age=300');
    await sendRows(req, res, db, found.id);
  });
  router.get(`${base}/visualizations`, limit, async (_req, res) => {
    res.json({ visualizations: await listVisualizations(db, NOBODY) });
  });
  router.get(`${base}/visualizations/:id`, limit, async (req, res) => {
    res.json({ visualization: await fullViz(db, String(req.params.id), NOBODY) });
  });

  return router;
}
