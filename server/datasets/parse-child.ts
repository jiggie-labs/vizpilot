/**
 * A process of its own that reads one large upload and ends. reader.ts starts it: the file's name and the limits arrive as a
 * message, its bytes on stdin, and the answer goes back as a message. Running out of memory ends this process, never the server.
 */
import { writeFileSync } from 'node:fs';
import { setPriority } from 'node:os';
import { ParseError, parseUpload, type Limits } from '../../shared/parse';
import { prepare } from './prepare';

export type Job = { filename: string; limits: Limits };
export type Answer =
  | { ok: true; profile: ReturnType<typeof prepare>['profile']; rowCount: number; columnCount: number; data: Uint8Array }
  | { ok: false; status?: 400 | 413; message: string };

// If the container runs out of memory, the system is to end this process and not the server. Only Linux has the file.
try {
  writeFileSync('/proc/self/oom_score_adj', '1000');
} catch {
  // Elsewhere there is nothing to set.
}

// The server's own work comes first: it is short, and someone is waiting for it.
try {
  setPriority(10);
} catch {
  // Where it isn't allowed, the two share the processor evenly.
}

const job = new Promise<Job>((resolve) => process.once('message', (message) => resolve(message as Job)));
// The server has gone: there is nobody to answer.
process.once('disconnect', () => process.exit());

async function read(): Promise<Answer> {
  const { filename, limits } = await job;
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
  try {
    const table = parseUpload(filename, Buffer.concat(chunks.splice(0)), limits);
    const { profile, rows, data } = prepare(table);
    return { ok: true, profile, rowCount: rows.length, columnCount: table.columns.length, data };
  } catch (error) {
    if (error instanceof ParseError) return { ok: false, status: error.status, message: error.message };
    return { ok: false, message: error instanceof Error ? (error.stack ?? error.message) : String(error) };
  }
}

const answer = await read();
process.send!(answer, undefined, undefined, () => process.disconnect());
