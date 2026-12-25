import type { DatasetProfile, VizState } from 'vizkit';
import type { ChatMessage, Visualization } from '../../shared/api';
import { findDataset, loadRows } from '../datasets/store';
import { lockUser, type Db } from '../db';
import { emitChanged } from '../events';
import { badRequest, HttpError } from '../http/errors';
import type { Services } from '../routes/shared';
import { drawView } from '../viz/draw';
import { bumpRev, findOwnViz, fullViz, insertMessage, listChat, listSteps } from '../viz/store';
import { builtinReply } from './builtin';
import { REFUSAL } from './service';
import { shareNote, takeShare, type Spent } from './share';

const MAX_REPLY = 8000;

/**
 * When the chart has nothing on it after a turn, the answer says why. This is worked out here from the data and the chart's
 * settings, for either assistant, so that it does not depend on a model noticing.
 */
async function explainEmpty(db: Db, userId: string, vizId: string, reply: string): Promise<string> {
  if (reply === REFUSAL) return reply;
  try {
    const viz = await findOwnViz(db, vizId, userId);
    const dataset = await findDataset(db, viz.dataset_id, userId);
    const [step] = await db.query('SELECT state FROM steps WHERE viz_id = $1 AND idx = $2', [vizId, viz.head]);
    const view = drawView(step!.state as VizState, await loadRows(db, db, dataset.id), dataset.profile as DatasetProfile);
    if (view.kind !== 'empty') return reply;
    const back = viz.head > 0 ? ' To go back, press Undo, or say "undo".' : '';
    const note = `The chart is empty. ${view.message}${back}`;
    return withNote(reply, note);
  } catch (error) {
    // The answer matters more than the note.
    console.warn(`Could not check whether the chart is empty: ${error instanceof Error ? error.message : 'error'}`);
    return reply;
  }
}

/** Control characters are refused by the database and by the agent service. */
export function cleanMessage(text: string): string {
  const message = text.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]|[\uD800-\uDFFF]/gu, '').trim();
  if (!message) throw badRequest('Type a message.');
  return message;
}

/** True also when that can't be told, so that it counts as usual. */
const accountExists = (db: Db, userId: string): Promise<boolean> =>
  db.query('SELECT 1 FROM users WHERE id = $1', [userId]).then((rows) => rows.length > 0, () => true);

const withNote = (reply: string, note: string) => (note ? `${reply.slice(0, MAX_REPLY - note.length - 2)}\n\n${note}` : reply);

/**
 * One chat turn: saves the question, asks the assistant, saves the answer with the steps it added. With `address` (an
 * account's message) it comes out of the day's share for that account and address.
 */
export async function runChat(
  { db, config, agents }: Services, userId: string, vizId: string, message: string, { orgId, address }: { orgId?: string; address?: string } = {},
): Promise<{ visualization: Visualization; reply: ChatMessage }> {
  // One at a time for each user, so that a tool call knows its visualization. An old row is left over from a crash.
  // The account first, as deleting it does: this row points at the account and at the chart.
  const claimed = await db.transaction(async (tx) => {
    await lockUser(tx, userId);
    return tx.query(
      `INSERT INTO agent_turns (user_id, viz_id) VALUES ($1,$2)
       ON CONFLICT (user_id) DO UPDATE SET viz_id = $2, steps = '[]', started_at = now()
       WHERE agent_turns.started_at < now() - interval '3 minutes'
       RETURNING user_id`,
      [userId, vizId],
    );
  });
  if (!claimed.length) throw new HttpError(429, 'busy', 'The assistant is still answering your last message.');
  try {
    await db.query(`DELETE FROM tool_calls WHERE created_at < now() - interval '1 day'`);
    const history = (await listChat(db, vizId)).map((m) => ({ role: m.role, content: m.content }));
    await insertMessage(db, vizId, 'user', message);
    const added = async () => ((await db.query('SELECT steps FROM agent_turns WHERE user_id = $1', [userId]))[0]?.steps ?? []) as number[];

    const share = agents && address !== undefined
      ? await takeShare(db, config.agents?.passKey ?? 'vizpilot', config.share, userId, address) : null;
    let content: string;
    let note = '';
    if (!agents) content = await builtinReply({ db, userId, vizId }, message);
    else if (share && 'why' in share) {
      // Past the share: the paid service isn't asked.
      content = await builtinReply({ db, userId, vizId }, message);
      note = shareNote(share);
    } else {
      let spent: Spent | undefined;
      let failed = false;
      try {
        content = await agents.reply({ userId, orgId, vizId, history, message, cost: (c) => (spent = c) });
      } catch (error) {
        failed = true;
        console.warn(`The agent service gave no answer: ${error instanceof Error ? error.message : 'error'}`);
        // If it already changed something, say what, and don't change it a second time.
        const made = await added();
        if (made.length) {
          const steps = (await listSteps(db, vizId)).filter((s) => made.includes(s.index));
          content = `I made this change, but couldn't finish my answer: ${steps.map((s) => s.summary).join('; ')}.`;
        } else content = await builtinReply({ db, userId, vizId }, message);
      } finally {
        // Deleting an account takes the service's record of a message with it, also one being answered. What that cost
        // can't be learned then, and counting little would let someone use up the day by deleting and signing up again.
        if (share && failed && !spent?.usd && (spent?.started ?? true) && !(await accountExists(db, userId))) {
          spent = { usd: 0, started: true, lost: true };
        }
        // The answer matters more than the count. If this fails, the hold stops counting by itself.
        await share?.settle(spent).catch((error) => console.warn(`The share could not be counted: ${error instanceof Error ? error.name : 'error'}`));
      }
    }

    content = withNote(await explainEmpty(db, userId, vizId, content), note);
    const steps = await listSteps(db, vizId);
    const made = [...new Set(await added())].filter((i) => steps[i]?.by === 'agent').sort((a, b) => a - b);
    const reply = await insertMessage(db, vizId, 'assistant', content.slice(0, MAX_REPLY).replace(/\u0000/g, ''), made);
    const rev = await bumpRev(db, vizId);
    emitChanged(vizId, rev);
    return { visualization: await fullViz(db, vizId, userId), reply };
  } finally {
    await db.query('DELETE FROM agent_turns WHERE user_id = $1 AND viz_id = $2', [userId, vizId]);
  }
}
