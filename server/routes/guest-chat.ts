/**
 * The assistant for someone without an account: a few messages for each address, ever. The chart and, for an upload, the file
 * come with each message. They are saved under a throwaway user while the assistant works, so that it runs exactly as it does
 * for an account, and deleted before the answer is sent. The agent service's record of the message is removed after it.
 */
import { createHmac, randomUUID } from 'node:crypto';
import { Router, type Request, type Response } from 'express';
import multer from 'multer';
import type { GuestAllowance } from '../../shared/api';
import { runChat } from '../agents/chat';
import { dropRemoval, noteRemoval, releaseRemoval, TURN_MINUTES } from '../agents/removals';
import { dropRows } from '../datasets/store';
import { badRequest, HttpError } from '../http/errors';
import { addressKey, limiters } from '../http/security';
import { browserChart, restoreChart, type BrowserChart } from '../viz/restore';
import { cleanMessage } from '../agents/chat';
import type { Services } from './shared';

/** All guests are one company to the agent service, so that together they have one daily limit, apart from the accounts'. */
export const GUEST_ORG = 'guests';
export const GUEST_PREFIX = 'guest-';
export const GUEST_MESSAGES = 2;
/** Each one holds a whole file in memory. */
const AT_ONCE = 3;

export function guestChatRoutes(services: Services) {
  const { db, config } = services;
  const router = Router();
  const limit = limiters(services);
  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: config.maxBytes, files: 1, fields: 3, fieldSize: 1024 * 1024, parts: 4 },
  }).single('file');
  let running = 0;

  // The address itself is not kept.
  const who = (req: Request) => createHmac('sha256', config.agents?.passKey ?? 'vizpilot').update(addressKey(req)).digest('hex');
  const left = async (address: string) => {
    const [row] = await db.query('SELECT used FROM guest_chats WHERE address = $1', [address]);
    return Math.max(0, GUEST_MESSAGES - Number(row?.used ?? 0));
  };
  const spent = () => new HttpError(403, 'guest_limit', 'You have used your free messages. Sign up or sign in to keep talking to the assistant.');

  router.get('/api/guest/chat', limit('guest-allowance', 120, 60_000), async (req, res) => {
    const allowance: GuestAllowance = { remaining: await left(who(req)), limit: GUEST_MESSAGES };
    res.json(allowance);
  });

  const receive = (req: Request, res: Response) =>
    new Promise<void>((resolve, reject) => {
      const late = setTimeout(() => {
        // Answer, then hang up: the rest of the body is not wanted.
        res.setHeader('Connection', 'close');
        res.once('finish', () => req.destroy());
        reject(new HttpError(408, 'too_slow', 'The upload took too long. Try a smaller file or a faster connection.'));
      }, config.guestUploadMs);
      upload(req, res, (error?: unknown) => {
        clearTimeout(late);
        if (error) reject(error);
        else resolve();
      });
    });

  // Attempts that came to nothing, counted before the file is read and apart from the free messages, so that a refused file
  // costs none of those. Being busy (429) is not the sender's doing, and having no free message left (403) reads no file:
  // that answer has to go on saying "sign up".
  const refused = limit('guest-refused', 10, 60 * 60_000, { failuresOnly: true, succeeded: (status) => status < 400 || status === 429 || status === 403 });

  router.post('/api/guest/chat', limit('guest-chat', 10, 60_000), refused, async (req, res) => {
    // Before the upload is read.
    if (!(await left(who(req)))) throw spent();
    // Gone already: there is nothing to read, and the reading would never end.
    if (req.socket.destroyed) return;
    if (running >= AT_ONCE) throw new HttpError(429, 'busy', 'The assistant is busy. Please try again in a moment.');
    running++;
    // Held until the work is over, not until the connection closes: the work goes on without its caller.
    try {
      await receive(req, res);
      await turn(req, res);
    } finally {
      running--;
    }
  });

  async function turn(req: Request, res: Response) {
    let chart: BrowserChart;
    try {
      chart = browserChart.parse(JSON.parse(String(req.body?.chart)));
    } catch (error) {
      if (error instanceof SyntaxError) throw badRequest('The chart was not understood.');
      throw error;
    }
    const message = cleanMessage(String(req.body?.message ?? '').slice(0, 2000));
    const userId = `${GUEST_PREFIX}${randomUUID()}`;
    const vizId = randomUUID();
    const address = who(req);

    // Left over from a crash.
    await db.transaction(async (tx) => {
      const old = await tx.query<{ id: string }>(
        `DELETE FROM users WHERE id LIKE $1 AND created_at < now() - interval '10 minutes' RETURNING id`, [`${GUEST_PREFIX}%`]);
      for (const { id } of old) await noteRemoval(tx, { orgId: GUEST_ORG, userId: id });
    });
    services.removals.noted();
    // The guest's own upload, if this message brought one. Read before the transaction, which would hold a database
    // connection for as long as a large file takes.
    const file = req.file && (await services.readFile(Buffer.from(req.file.originalname, 'latin1').toString('utf8'), req.file.buffer, config));
    const uploaded = file ? randomUUID() : null;
    /** Whether the assistant was asked, so that the agent service may have a record. */
    let asked = false;
    const removal = { orgId: GUEST_ORG, userId };
    let answer: object | undefined;
    try {
      await db.transaction(async (tx) => {
        await tx.query('INSERT INTO users (id, email, name) VALUES ($1,$2,$3)', [userId, `${userId}@guest.invalid`, 'Guest']);
        if (file) {
          await tx.query(
            `INSERT INTO datasets (id, owner_id, name, description, source, row_count, column_count, profile, data)
             VALUES ($1,$2,'Your data','',NULL,$3,$4,$5,$6)`,
            [uploaded, userId, file.rowCount, file.columnCount, JSON.stringify(file.profile), file.data],
          );
        }
        await restoreChart(tx, userId, vizId, { ...chart, datasetId: uploaded ?? chart.datasetId });
        // Before the assistant is asked: if this server stops during the turn, its record is still removed.
        await noteRemoval(tx, removal, TURN_MINUTES);
      });
      services.removals.noted();

      // Counted only once the chart is good, and in one statement, so that messages sent together can't slip past.
      const [counted] = await db.query(
        `INSERT INTO guest_chats (address, used) VALUES ($1,1)
         ON CONFLICT (address) DO UPDATE SET used = guest_chats.used + 1 WHERE guest_chats.used < $2 RETURNING used`,
        [address, GUEST_MESSAGES],
      );
      if (!counted) throw spent();
      try {
        asked = true;
        const { visualization } = await runChat(services, userId, vizId, message, { orgId: GUEST_ORG });
        answer = { visualization, remaining: await left(address), limit: GUEST_MESSAGES };
      } catch (error) {
        await db.query('UPDATE guest_chats SET used = used - 1 WHERE address = $1', [address]);
        throw error;
      }
    } finally {
      if (uploaded) dropRows(db, uploaded);
      // The answer matters more. What can't be deleted now goes with a later message, and the note stays.
      await db.transaction(async (tx) => {
        await tx.query('DELETE FROM tool_calls WHERE user_id = $1', [userId]);
        await tx.query('DELETE FROM users WHERE id = $1', [userId]);
        await (asked ? releaseRemoval(tx, removal) : dropRemoval(tx, removal));
      }).catch((error) => console.warn(`A guest's turn could not be cleared away: ${error instanceof Error ? error.name : 'error'}`));
      // With no answer to send first.
      if (asked && !answer) void services.removals.now(removal);
    }
    res.json(answer);
    // Not waited for: neither the guest nor the next one waits for the service. The daily limit all guests share stays.
    if (asked) void services.removals.now(removal);
  }

  return router;
}
