/**
 * Turns an upload into what is stored. A large file takes seconds, so it is read in a process of its own and the server goes
 * on answering. One is read at a time, a few may wait, and the rest are told the server is busy. A process rather than a
 * worker thread: a thread that runs out of memory can take the whole server with it, and the server's own
 * --max-old-space-size overrides a thread's memory limit.
 */
import { fork } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { DatasetProfile } from 'vizkit';
import { unpackedSize } from '../../shared/parse';
import { HttpError } from '../http/errors';
import { parseError, parseUpload, type Limits } from './parse';
import type { Answer, Job } from './parse-child';
import { prepare } from './prepare';

export interface Prepared {
  profile: DatasetProfile;
  rowCount: number;
  columnCount: number;
  /** The typed rows, as gzipped JSON. */
  data: Buffer;
}

export interface ReaderOptions {
  /** Files up to this size are read by the server itself, mostly in a few hundred milliseconds or less on one processor. */
  inlineBytes: number;
  /** A file that small is still read apart if its rows take more than this unpacked. */
  inlineUnpacked: number;
  /** How many large files may wait while one is read. */
  waiting: number;
  /** One reading. The largest files allowed take a few seconds. */
  timeoutMs: number;
  /** The reading process's heap. The largest files allowed need under 128 MB. */
  heapMb: number;
  /** The program to run. */
  script: URL;
}

// Run from source (dev and tests) this file is TypeScript; in the build, parse-child.js lies beside the server's bundle.
const fromSource = import.meta.url.endsWith('.ts');

const DEFAULTS: ReaderOptions = {
  inlineBytes: 256 * 1024,
  inlineUnpacked: 4 * 1024 * 1024,
  waiting: 3,
  timeoutMs: 30_000,
  heapMb: 256,
  script: new URL(fromSource ? './parse-child.ts' : './parse-child.js', import.meta.url),
};

const busy = () => new HttpError(429, 'busy', 'The server is busy reading other files. Please try again in a moment.');
const tooMuch = () => new HttpError(413, 'too_large', 'This file needs more memory than the server has to read it. Try a smaller one.');
const tooSlow = () => new HttpError(408, 'too_slow', 'Reading the file took too long. Try a smaller one.');
const failed = () => new HttpError(500, 'error', 'The file could not be read. Please try again.');

function inProcess(options: ReaderOptions, job: Job, bytes: Buffer): Promise<Prepared> {
  return new Promise((resolve, reject) => {
    const loader = options.script.pathname.endsWith('.ts')
      ? ['--import', pathToFileURL(createRequire(import.meta.url).resolve('tsx')).href]
      : [];
    const child = fork(fileURLToPath(options.script), [], {
      execArgv: [`--max-old-space-size=${options.heapMb}`, ...loader],
      // None of the server's secrets: it only reads a file.
      env: { NODE_ENV: process.env.NODE_ENV, TMPDIR: process.env.TMPDIR },
      stdio: ['pipe', 'ignore', 'inherit', 'ipc'],
      serialization: 'advanced',
    });
    let answer: Answer | undefined;
    let late = false;
    const timer = setTimeout(() => {
      late = true;
      child.kill('SIGKILL');
    }, options.timeoutMs);
    const end = (result: Prepared | Error) => {
      clearTimeout(timer);
      if (result instanceof Error) reject(result);
      else resolve(result);
    };
    child.on('message', (message) => (answer = message as Answer));
    child.on('error', (error) => {
      console.error('file reader:', error.message);
      // Not started, or it can't be spoken to. Either way it is not to be left running.
      child.kill('SIGKILL');
      end(failed());
    });
    // After the last message has arrived.
    child.on('close', (code, signal) => {
      // Nothing may be thrown from here: there is no request to catch it, and the server would end.
      try {
        settle(code, signal);
      } catch (error) {
        console.error('file reader:', error instanceof Error ? error.message : String(error));
        end(failed());
      }
    });
    const settle = (code: number | null, signal: NodeJS.Signals | null) => {
      if (answer?.ok) {
        const { ok: _, data, ...rest } = answer;
        // Without the rows it is no answer: this throws, and is caught above.
        end({ ...rest, data: Buffer.from(data.buffer, data.byteOffset, data.byteLength) });
      } else if (answer) {
        end(answer.status ? parseError(answer.status, answer.message) : new Error(answer.message));
      } else if (late) end(tooSlow());
      else {
        console.error(`file reader ended early (${signal ?? code})`);
        // Node aborts when its own heap is full: the file asks too much. The system kills when the whole container is full,
        // which may be no fault of this file, so it is worth sending again.
        end(signal === 'SIGABRT' || code === 134 ? tooMuch() : signal === 'SIGKILL' ? busy() : failed());
      }
    };
    // It can end before it has taken the whole file.
    child.stdin!.on('error', () => {});
    child.send(job, () => {});
    child.stdin!.end(bytes);
  });
}

export function createReader(overrides: Partial<ReaderOptions> = {}) {
  const options = { ...DEFAULTS, ...overrides };
  let running = false;
  const queue: (() => void)[] = [];
  return async (filename: string, bytes: Buffer, { maxRows, maxColumns }: Limits): Promise<Prepared> => {
    const limits = { maxRows, maxColumns };
    if (bytes.length <= options.inlineBytes) {
      const table = parseUpload(filename, bytes, limits);
      // A small file with long column names unpacks to a large one, and packing that takes as long as a large file does.
      if (unpackedSize(table) <= options.inlineUnpacked) {
        const { profile, rows, data } = prepare(table);
        return { profile, data, rowCount: rows.length, columnCount: table.columns.length };
      }
    }
    if (!running) running = true;
    else if (queue.length < options.waiting) await new Promise<void>((turn) => queue.push(turn));
    else throw busy();
    try {
      return await inProcess(options, { filename, limits }, bytes);
    } finally {
      // The turn passes straight on, so that a newcomer can't jump the queue.
      const next = queue.shift();
      if (next) next();
      else running = false;
    }
  };
}
