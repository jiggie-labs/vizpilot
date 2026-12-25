import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { Request, Response } from 'express';
import type { Queryable } from '../db';
import { notFound } from '../http/errors';
import { storedRows, unpacked } from './unpack';

/**
 * Answers `{"rows": [...]}` with the stored JSON as it is, unpacked on the way out and never read. However large the dataset
 * and however many ask at once, each answer holds about a megabyte. Call findDataset first: this checks no ownership.
 */
export async function sendRows(req: Request, res: Response, q: Queryable, id: string) {
  const [found] = await q.query('SELECT md5(data) AS tag FROM datasets WHERE id = $1', [id]);
  if (!found) throw notFound();
  res.setHeader('ETag', `"${found.tag}"`);
  res.type('json');
  if (req.fresh) return void res.status(304).end();
  if (req.method === 'HEAD') return void res.end();
  async function* body() {
    yield '{"rows":';
    yield* unpacked(storedRows(q, id));
    yield '}';
  }
  try {
    await pipeline(Readable.from(body(), { objectMode: false }), res);
  } catch (error) {
    if (!res.headersSent) throw error;
    // Too late to say so: the answer is cut off, and the browser sees that it is not whole.
    const { code, message } = error as NodeJS.ErrnoException;
    if (code !== 'ERR_STREAM_PREMATURE_CLOSE') console.error('sending rows:', message);
    res.destroy();
  }
}
