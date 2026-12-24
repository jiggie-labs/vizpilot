import type { ChatMessage, Visualization } from '../../shared/api';
import { emitChanged } from '../events';
import { badRequest, HttpError } from '../http/errors';
import type { Services } from '../routes/shared';
import { bumpRev, fullViz, insertMessage, listChat, listSteps } from '../viz/store';
import { builtinReply } from './builtin';

/** Control characters are refused by the database and by the agent service. */
export function cleanMessage(text: string): string {
  const message = text.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]|[\uD800-\uDFFF]/gu, '').trim();
  if (!message) throw badRequest('Type a message.');
  return message;
}

/** One chat turn: saves the question, asks the assistant, saves the answer with the steps it added. */
export async function runChat(
  { db, agents }: Services, userId: string, vizId: string, message: string, orgId?: string,
): Promise<{ visualization: Visualization; reply: ChatMessage }> {
  // One at a time for each user, so that a tool call knows its visualization. An old row is left over from a crash.
  const claimed = await db.query(
    `INSERT INTO agent_turns (user_id, viz_id) VALUES ($1,$2)
     ON CONFLICT (user_id) DO UPDATE SET viz_id = $2, steps = '[]', started_at = now()
     WHERE agent_turns.started_at < now() - interval '3 minutes'
     RETURNING user_id`,
    [userId, vizId],
  );
  if (!claimed.length) throw new HttpError(429, 'busy', 'The assistant is still answering your last message.');
  try {
    await db.query(`DELETE FROM tool_calls WHERE created_at < now() - interval '1 day'`);
    const history = (await listChat(db, vizId)).map((m) => ({ role: m.role, content: m.content }));
    await insertMessage(db, vizId, 'user', message);
    const added = async () => ((await db.query('SELECT steps FROM agent_turns WHERE user_id = $1', [userId]))[0]?.steps ?? []) as number[];

    let content: string;
    if (!agents) content = await builtinReply({ db, userId, vizId }, message);
    else {
      try {
        content = await agents.reply({ userId, orgId, vizId, history, message });
      } catch (error) {
        console.warn(`The agent service gave no answer: ${error instanceof Error ? error.message : 'error'}`);
        // If it already changed something, say what, and don't change it a second time.
        const made = await added();
        if (made.length) {
          const steps = (await listSteps(db, vizId)).filter((s) => made.includes(s.index));
          content = `I made this change, but couldn't finish my answer: ${steps.map((s) => s.summary).join('; ')}.`;
        } else content = await builtinReply({ db, userId, vizId }, message);
      }
    }

    const steps = await listSteps(db, vizId);
    const made = [...new Set(await added())].filter((i) => steps[i]?.by === 'agent').sort((a, b) => a - b);
    const reply = await insertMessage(db, vizId, 'assistant', content.slice(0, 8000).replace(/\u0000/g, ''), made);
    const rev = await bumpRev(db, vizId);
    emitChanged(vizId, rev);
    return { visualization: await fullViz(db, vizId, userId), reply };
  } finally {
    await db.query('DELETE FROM agent_turns WHERE user_id = $1 AND viz_id = $2', [userId, vizId]);
  }
}
