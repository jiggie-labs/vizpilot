import express, { Router } from 'express';
import { VizError } from 'vizkit';
import { checkPass } from '../agents/pass';
import { CHANGING_TOOLS, tools } from '../agents/tools';
import { HttpError } from '../http/errors';
import { GUEST_ORG, GUEST_PREFIX } from './guest-chat';
import type { Services } from './shared';

/** The service takes no longer answer than this. */
const MAX_ANSWER = 60 * 1024;

/**
 * The tools for the agent service. No cookie works here, only the service's signed pass. The user comes from the pass, and the
 * visualization from the chat that user has in flight, so a model can't reach anything else.
 */
export function agentToolRoutes({ db, config }: Services) {
  const router = Router();
  router.post('/agent-tools/:tool', express.raw({ type: () => true, limit: '64kb' }), async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const name = String(req.params.tool);
    const body = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    const pass = config.agents && checkPass(req.headers.authorization, {
      key: config.agents.passKey, client: config.agents.client, tool: name, body,
    });
    // An account is its own company. Guests are all in one.
    const known = pass && (pass.orgId === pass.userId || (pass.orgId === GUEST_ORG && pass.userId.startsWith(GUEST_PREFIX)));
    if (!pass || !known) {
      res.status(401).json({ error: 'Not allowed' });
      return;
    }
    const tool = Object.hasOwn(tools, name) ? tools[name] : undefined;
    if (!tool) {
      res.status(404).json({ error: 'Not found' });
      return;
    }
    const [turn] = await db.query(
      `SELECT viz_id FROM agent_turns WHERE user_id = $1 AND started_at > now() - interval '3 minutes'`,
      [pass.userId],
    );
    if (!turn) {
      res.status(422).json({ error: 'The chat this was for has ended. Nothing was changed.' });
      return;
    }
    const callKey = CHANGING_TOOLS.has(name) ? pass.key : null;
    if (callKey) {
      const [earlier] = await db.query('SELECT answer FROM tool_calls WHERE key = $1 AND (user_id = $2 OR user_id IS NULL)', [callKey, pass.userId]);
      if (earlier) {
        res.type('application/json').send(earlier.answer);
        return;
      }
    }
    let args: unknown;
    try {
      args = JSON.parse(body.toString('utf8')).arguments ?? {};
    } catch {
      res.status(400).json({ error: 'Wrong arguments' });
      return;
    }
    try {
      let answer = JSON.stringify(await tool({ db, userId: pass.userId, vizId: turn.viz_id }, args));
      // Never an error after a change: the service would think nothing happened.
      if (Buffer.byteLength(answer) > MAX_ANSWER) answer = JSON.stringify({ note: 'Done, but the description is too long to send.' });
      if (callKey) await db.query('INSERT INTO tool_calls (key, answer, user_id) VALUES ($1,$2,$3) ON CONFLICT (key) DO NOTHING', [
        callKey, answer, pass.userId,
      ]);
      res.type('application/json').send(answer);
    } catch (error) {
      if (error instanceof VizError || (error instanceof HttpError && error.status < 500)) res.status(422).json({ error: error.message });
      else throw error;
    }
  });
  return router;
}
