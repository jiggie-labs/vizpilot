/**
 * Stored rows, unpacked a little at a time. Nothing here holds the whole text, so that a dataset of any size can be sent or
 * read, one saved before there was a limit on the unpacked size among them.
 */
import { Readable, pipeline } from 'node:stream';
import { StringDecoder } from 'node:string_decoder';
import { createGunzip } from 'node:zlib';
import type { Row } from 'vizkit';
import type { Queryable } from '../db';
import { notFound } from '../http/errors';

/** Packed bytes fetched from the database at a time. */
const FETCH = 512 * 1024;
/** Packed bytes unpacked at a time. Gzip can grow them a thousandfold. */
const FEED = 8 * 1024;
/** Text read as JSON between two looks at what else is waiting: a few milliseconds. */
const BATCH = 256 * 1024;

function* slices(data: Uint8Array) {
  for (let at = 0; at < data.length; at += FEED) yield data.subarray(at, at + FEED);
}

/** A dataset's packed rows, straight from the database. No connection is held between pieces. */
export async function* storedRows(q: Queryable, id: string) {
  for (let from = 1; ; from += FETCH) {
    const [found] = await q.query('SELECT substring(data FROM $2::int FOR $3::int) AS part FROM datasets WHERE id = $1', [id, from, FETCH]);
    if (!found) throw notFound();
    yield* slices(found.part);
    if (found.part.length < FETCH) return;
  }
}

/** The JSON text of packed rows, in pieces, as fast as it is taken. */
export async function* unpacked(packed: Uint8Array | AsyncIterable<Uint8Array>): AsyncGenerator<Buffer> {
  const gunzip = createGunzip();
  // A failure on either side ends the loop below with that error.
  pipeline(Readable.from(packed instanceof Uint8Array ? slices(packed) : packed, { highWaterMark: 1 }), gunzip, () => {});
  yield* gunzip;
}

/** A string, or the end of one: the rows are flat, so a closing brace outside a string ends a row. */
const TOKEN = /"[^"\\]*(?:\\[^][^"\\]*)*("?)|\}/g;

/** Where the last whole row in the text ends, or 0. */
function lastRowEnd(text: string): number {
  let end = 0;
  TOKEN.lastIndex = 0;
  for (let token = TOKEN.exec(text); token; token = TOKEN.exec(text)) {
    if (token[0] === '}') end = TOKEN.lastIndex;
    // A string that goes on in the next piece.
    else if (!token[1]) break;
  }
  return end;
}

export async function parseRows(packed: Uint8Array): Promise<Row[]> {
  const rows: Row[] = [];
  const decoder = new StringDecoder('utf8');
  let text = '';
  let wanted = BATCH;
  const take = async () => {
    const end = lastRowEnd(text);
    // A row longer than a batch: wait for more of it, and don't look at it again for every piece.
    wanted = end ? BATCH : text.length * 2;
    if (!end) return;
    // What stands before a batch is the array's opening bracket or the comma after the last one.
    for (const row of JSON.parse(`[${text.slice(text.indexOf('{'), end)}]`) as Row[]) rows.push(row);
    text = text.slice(end);
    await new Promise((resume) => setImmediate(resume));
  };
  for await (const piece of unpacked(packed)) {
    text += decoder.write(piece);
    if (text.length >= wanted) await take();
  }
  await take();
  return rows;
}
