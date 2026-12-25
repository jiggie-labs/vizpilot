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
export async function sendRows(req: Request, res: Response, q: Queryable, id: string, cache: string) {
  const [found] = await q.query('SELECT md5(data) AS tag FROM datasets WHERE id = $1', [id]);
  if (!found) throw notFound();
  // Should anything below fail, the error handler takes this back.
  res.setHeader('ETag', `"${found.tag}"`);
  // Caching only for an answer that is on its way: a browser would go on showing a failure sent with it.
  const answer = () => {
    res.setHeader('Cache-Control', cache);
    res.type('json');
  };
  if (req.fresh || req.method === 'HEAD') {
    answer();
    return void res.status(req.fresh ? 304 : 200).end();
  }
  const pieces = unpacked(storedRows(q, id));
  // The first piece before anything is promised, so that a failure to fetch it is answered as one.
  const first = await pieces.next();
  answer();
  async function* body() {
    yield '{"rows":';
    if (!first.done) yield first.value;
    yield* pieces;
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
  } finally {
    // Ends the unpacking, also when the answer was never begun.
    await pieces.return(undefined);
  }
}
