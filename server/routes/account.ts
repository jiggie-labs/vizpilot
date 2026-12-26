/** A person's own account: where they are signed in, a copy of everything kept about them, and deleting it all. */
import { Router, type Response } from 'express';
import { z } from 'zod';
import type { AccountInfo, SessionInfo } from '../../shared/api';
import { noteRemoval } from '../agents/removals';
import { audit } from '../audit';
import { clientFor, type Provider } from '../auth/oauth';
import { passwordChecker } from '../auth/passwords';
import { asking, clearCheckCookie, confirmedSeconds, startCheck, useCheck } from '../auth/recheck';
import { clearSessionCookie, currentSession, requireUser, sessionHandle } from '../auth/sessions';
import { unpacked } from '../datasets/unpack';
import { HttpError, notFound } from '../http/errors';
import { limiters } from '../http/security';
import { lockUser } from '../db';
import { listChat, listSteps } from '../viz/store';
import type { Services } from './shared';

const iso = (value: unknown) => (value ? new Date(value as string).toISOString() : null);

const deletion = z.object({ email: z.string().trim().toLowerCase().max(254), password: z.string().max(200).optional() });

/** Until the download can take more, or is gone. */
const drained = (res: Response) =>
  new Promise<void>((resolve) => {
    const done = () => {
      res.off('drain', done).off('close', done);
      resolve();
    };
    res.on('drain', done).on('close', done);
  });

export function accountRoutes(services: Services) {
  const { db, config } = services;
  const limit = limiters(services);
  const router = Router();
  const signedIn = requireUser(db);
  const check = passwordChecker(config.scryptCost);
  const base = '/api/account';

  /** The providers this account can confirm with: linked to it, and switched on here. */
  const recheckWith = async (userId: string): Promise<Provider[]> =>
    (await db.query<{ provider: Provider }>('SELECT DISTINCT provider FROM oauth_accounts WHERE user_id = $1 ORDER BY provider DESC', [userId]))
      .map((row) => row.provider)
      .filter((provider) => clientFor(config, provider).client);

  router.get(base, signedIn, async (req, res) => {
    const [row] = await db.query('SELECT created_at, password_hash IS NOT NULL AS has_password FROM users WHERE id = $1', [req.user!.id]);
    const account: AccountInfo = {
      ...req.user!,
      createdAt: iso(row!.created_at)!,
      hasPassword: row!.has_password,
      recheckWith: row!.has_password ? [] : await recheckWith(req.user!.id),
      confirmedSeconds: row!.has_password ? null : await confirmedSeconds(db, asking(config, req, req.user!.id)),
    };
    res.json({ account });
  });

  // A change, so that another site can't send someone off to confirm. It returns the provider's address.
  router.post(`${base}/recheck`, signedIn, limit('recheck', 20, 15 * 60_000, { key: (req) => req.user!.id }), async (req, res) => {
    const { provider } = z.object({ provider: z.enum(['google', 'github']) }).parse(req.body);
    const [row] = await db.query('SELECT password_hash IS NOT NULL AS has_password FROM users WHERE id = $1', [req.user!.id]);
    if (row!.has_password) throw new HttpError(400, 'has_password', 'This account is confirmed with its password.');
    const { client, redirectUri } = clientFor(config, provider);
    if (!client || !(await recheckWith(req.user!.id)).includes(provider)) {
      throw new HttpError(400, 'no_recheck', 'This account can’t be confirmed that way.');
    }
    res.json({ url: await startCheck(db, config, res, asking(config, req, req.user!.id), provider, client, redirectUri) });
  });

  const sessions = (userId: string) =>
    db.query(
      'SELECT id, device, created_at, expires_at FROM sessions WHERE user_id = $1 AND expires_at > now() ORDER BY created_at DESC NULLS LAST',
      [userId],
    );

  router.get(`${base}/sessions`, signedIn, async (req, res) => {
    const current = currentSession(req);
    const list: SessionInfo[] = (await sessions(req.user!.id)).map((s) => ({
      id: sessionHandle(s.id),
      current: sessionHandle(s.id) === current,
      device: s.device,
      signedInAt: iso(s.created_at),
      expiresAt: iso(s.expires_at)!,
    }));
    res.json({ sessions: list });
  });

  router.delete(`${base}/sessions/:id`, signedIn, async (req, res) => {
    const handle = String(req.params.id);
    const ended = await db.query('DELETE FROM sessions WHERE user_id = $1 AND left(id, 16) = $2 RETURNING user_id', [req.user!.id, handle]);
    if (!ended.length) throw notFound();
    if (handle === currentSession(req)) clearSessionCookie(config, res);
    await audit(db, req.user!.id, 'session_revoked');
    res.json({ ok: true });
  });

  // Everywhere, this browser too.
  router.delete(`${base}/sessions`, signedIn, async (req, res) => {
    await db.query('DELETE FROM sessions WHERE user_id = $1', [req.user!.id]);
    // A reset link in someone's inbox would let them straight back in.
    await db.query('DELETE FROM password_resets WHERE user_id = $1', [req.user!.id]);
    clearSessionCookie(config, res);
    await audit(db, req.user!.id, 'signed_out_everywhere');
    res.json({ ok: true });
  });

  router.get(`${base}/export`, signedIn, limit('export', 5, 60 * 60_000, { key: (req) => req.user!.id }), async (req, res) => {
    await audit(db, req.user!.id, 'export');
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="vizpilot-data.json"');
    await writeExport(res, req.user!.id);
    res.end();
  });

  /** Written piece by piece: all of one account's rows together may not fit in memory. */
  async function writeExport(res: Response, userId: string) {
    const write = async (text: string | Buffer) => {
      if (res.destroyed) throw new Error('the download was cut off');
      if (!res.write(text)) await drained(res);
    };
    const list = async <T>(name: string, items: T[], one: (item: T) => Promise<void>) => {
      await write(`,${JSON.stringify(name)}:[`);
      for (const [i, item] of items.entries()) {
        if (i) await write(',');
        await one(item);
      }
      await write(']');
    };

    const [user] = await db.query('SELECT id, email, name, created_at, password_hash IS NOT NULL AS has_password FROM users WHERE id = $1', [userId]);
    const providers = await db.query('SELECT provider, provider_user_id FROM oauth_accounts WHERE user_id = $1', [userId]);
    await write(`{"exportedAt":${JSON.stringify(new Date().toISOString())},"account":${JSON.stringify({
      id: user!.id,
      email: user!.email,
      name: user!.name,
      createdAt: iso(user!.created_at),
      hasPassword: user!.has_password,
      signInWith: providers.map((p) => ({ provider: p.provider, id: p.provider_user_id })),
    })}`);

    await list('sessions', await sessions(userId), (s) =>
      write(JSON.stringify({ device: s.device, signedInAt: iso(s.created_at), expiresAt: iso(s.expires_at) })));

    const datasets = await db.query('SELECT id FROM datasets WHERE owner_id = $1 ORDER BY created_at', [userId]);
    await list('datasets', datasets, async ({ id }) => {
      const [d] = await db.query('SELECT * FROM datasets WHERE id = $1 AND owner_id = $2', [id, userId]);
      // Deleted while the file was being written.
      if (!d) return write('null');
      const head = JSON.stringify({ id: d.id, name: d.name, createdAt: iso(d.created_at), columns: d.profile.columns.map((c: { name: string }) => c.name) });
      // The rows are kept as this very JSON, packed.
      await write(`${head.slice(0, -1)},"rows":`);
      for await (const piece of unpacked(d.data)) await write(piece);
      await write('}');
    });

    const vizs = await db.query(
      `SELECT v.*, p.slug, p.name AS public_name, p.published_at FROM visualizations v
       LEFT JOIN publications p ON p.viz_id = v.id WHERE v.owner_id = $1 ORDER BY v.created_at`,
      [userId],
    );
    await list('visualizations', vizs, async (v) => {
      await write(JSON.stringify({
        id: v.id,
        name: v.name,
        description: v.description,
        chartType: v.chart_type,
        datasetId: v.dataset_id,
        currentStep: v.head,
        createdAt: iso(v.created_at),
        updatedAt: iso(v.updated_at),
        publication: v.slug
          ? { name: v.public_name, publishedAt: iso(v.published_at), url: `${config.appUrl ?? ''}/p/${v.slug}` }
          : null,
        steps: await listSteps(db, v.id),
        chat: await listChat(db, v.id),
      }));
    });

    const activity = await db.query('SELECT at, action FROM audit_log WHERE user_id = $1 ORDER BY id', [userId]);
    await list('activity', activity, (a) => write(JSON.stringify({ at: iso(a.at), action: a.action })));
    await write('}');
  }

  router.delete(
    base,
    signedIn,
    limit('delete-account', 8, 15 * 60_000, { key: (req) => req.user!.id, failuresOnly: true }),
    async (req, res) => {
      const body = deletion.parse(req.body);
      const userId = req.user!.id;
      const [user] = await db.query('SELECT email, password_hash FROM users WHERE id = $1', [userId]);
      if (body.email !== user!.email) throw new HttpError(400, 'not_confirmed', 'Type your account’s email address exactly to confirm.');
      if (user!.password_hash && !(await check(body.password ?? '', user!.password_hash))) {
        // Not 401: that means the session is over.
        throw new HttpError(403, 'wrong_password', 'The password is not right.');
      }
      // Only rows that are this person's. Everything that hangs off them goes with them: steps, chats, published links,
      // sessions, reset links, sign-in links and import records. What the agent service keeps is noted here and removed there.
      await db.transaction(async (tx) => {
        // First, as everything that adds to an account does: taken later, the two could each wait for the other.
        await lockUser(tx, userId);
        // Without a password the typed address is all the request holds, and the session can read that. So it also takes
        // a fresh sign-in with the provider, used up here.
        if (!user!.password_hash && !(await useCheck(tx, asking(config, req, userId)))) {
          throw new HttpError(403, 'not_rechecked', 'Confirm with the provider you sign in with, then delete within 5 minutes.');
        }
        // The release before didn't say whose these were. After ten minutes their runs are long over, whoever's they are.
        await tx.query(`DELETE FROM tool_calls WHERE user_id = $1 OR (user_id IS NULL AND created_at < now() - interval '10 minutes')`, [userId]);
        await tx.query('DELETE FROM visualizations WHERE owner_id = $1', [userId]);
        await tx.query('DELETE FROM datasets WHERE owner_id = $1', [userId]);
        await tx.query('DELETE FROM users WHERE id = $1', [userId]);
        // The agent service's own records of them. An account is its own company there.
        await noteRemoval(tx, { orgId: userId });
      });
      clearSessionCookie(config, res);
      clearCheckCookie(config, res);
      // The browser's own cached copies of their rows.
      res.setHeader('Clear-Site-Data', '"cache"');
      await audit(db, userId, 'account_deleted');
      // Deleted here whatever happens there.
      await services.removals.now({ orgId: userId });
      res.json({ ok: true });
    },
  );

  return router;
}
