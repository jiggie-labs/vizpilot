import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import multer from 'multer';
import { recommendCharts } from 'vizkit';
import { MAX_DATASETS } from '../../shared/parse';
import { audit } from '../audit';
import { requireUser } from '../auth/sessions';
import { parseUpload } from '../datasets/parse';
import { findDataset, loadRows, prepare, SUMMARY_COLUMNS, toDataset, toSummary } from '../datasets/store';
import { lockUser, type Queryable } from '../db';
import { badRequest, forbidden, HttpError } from '../http/errors';
import { limiters } from '../http/security';
import { once } from '../imports';
import type { Services } from './shared';

export function datasetRoutes(services: Services) {
  const { db, config } = services;
  const limit = limiters(services);
  const router = Router();
  const signedIn = requireUser(db);
  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: config.maxBytes, files: 1, fields: 5, fieldSize: 1000, parts: 6 },
  }).single('file');

  router.get('/api/datasets', signedIn, async (req, res) => {
    const rows = await db.query(
      `SELECT ${SUMMARY_COLUMNS} FROM datasets WHERE owner_id IS NULL OR owner_id = $1 ORDER BY (owner_id IS NOT NULL), created_at DESC, name`,
      [req.user!.id],
    );
    res.json({ datasets: rows.map(toSummary) });
  });

  router.post('/api/datasets', signedIn, limit('upload', 30, 10 * 60_000, { key: (req) => req.user!.id }), upload, async (req, res) => {
    const file = req.file;
    if (!file) throw badRequest('Choose a file to upload.');
    const userId = req.user!.id;
    const full = () => new HttpError(409, 'limit', `You can keep at most ${MAX_DATASETS} datasets. Delete one first.`);
    const count = async (q: Queryable) => Number((await q.query('SELECT count(*) AS n FROM datasets WHERE owner_id = $1', [userId]))[0]!.n);
    // Set when the file is work brought over from the browser.
    const clientId = typeof req.body?.clientId === 'string' && req.body.clientId ? req.body.clientId.slice(0, 100) : null;
    if (!clientId && (await count(db)) >= MAX_DATASETS) throw full();
    // Multer reads the name as latin1.
    const filename = Buffer.from(file.originalname, 'latin1').toString('utf8');
    const table = parseUpload(filename, file.buffer, config);
    const { profile, rows, data } = prepare(table);
    const name = (typeof req.body?.name === 'string' && req.body.name.trim()) || filename.replace(/\.[a-z]+$/i, '') || 'Dataset';
    const insert = async (q: Queryable, id: string) => {
      // Again, with the account locked, so that uploads sent together can't get past the limit.
      if ((await count(q)) >= MAX_DATASETS) throw full();
      await q.query(
        `INSERT INTO datasets (id, owner_id, name, description, source, row_count, column_count, profile, data)
         VALUES ($1,$2,$3,'',NULL,$4,$5,$6,$7)`,
        [id, userId, name.replace(/\u0000/g, '').slice(0, 120), rows.length, table.columns.length, JSON.stringify(profile), data],
      );
    };
    let id: string = randomUUID();
    id = await db.transaction(async (tx) => {
      await lockUser(tx, userId);
      if (clientId) return once(tx, userId, clientId, 'datasets', (newId) => insert(tx, newId), id);
      await insert(tx, id);
      return id;
    });
    await audit(db, userId, 'dataset_uploaded');
    res.json({ dataset: toDataset(await findDataset(db, id, userId)) });
  });

  router.get('/api/datasets/:id', signedIn, async (req, res) => {
    const dataset = toDataset(await findDataset(db, String(req.params.id), req.user!.id));
    res.json({ dataset, recommendations: recommendCharts(dataset.profile) });
  });

  router.get('/api/datasets/:id/rows', signedIn, async (req, res) => {
    const found = await findDataset(db, String(req.params.id), req.user!.id);
    const rows = await loadRows(db, db, found.id);
    // A shared sample can change with a new release; an upload never does.
    res.setHeader('Cache-Control', found.owner_id === null ? 'private, max-age=300' : 'private, max-age=86400');
    res.setHeader('Vary', 'Cookie');
    res.json({ rows });
  });

  router.delete('/api/datasets/:id', signedIn, async (req, res) => {
    const found = await findDataset(db, String(req.params.id), req.user!.id);
    if (found.owner_id === null) throw forbidden('The sample datasets can’t be deleted.');
    const inUse = () => new HttpError(409, 'in_use', 'A visualization uses this dataset. Delete the visualization first.');
    const [used] = await db.query('SELECT 1 FROM visualizations WHERE dataset_id = $1 LIMIT 1', [found.id]);
    if (used) throw inUse();
    await db.query('DELETE FROM datasets WHERE id = $1 AND owner_id = $2', [found.id, req.user!.id]);
    await audit(db, req.user!.id, 'dataset_deleted');
    res.json({ ok: true });
  });

  return router;
}
