import { Router } from 'express';
import { limiter } from '../http/security';
import { readPublic } from '../viz/publish';
import type { Services } from './shared';

/** The only route that shows a user's work without signing in. */
export function publicRoutes({ db }: Services) {
  const router = Router();
  router.get('/api/public/:slug', limiter(120, 60_000), async (req, res) => {
    res.json({ chart: await readPublic(db, String(req.params.slug)) });
  });
  return router;
}
