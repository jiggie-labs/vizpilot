import type { ErrorRequestHandler } from 'express';
import multer from 'multer';
import { ZodError } from 'zod';
import { VizError } from 'vizkit';

export class HttpError extends Error {
  status: number;
  code: string;
  /** Extra fields beside `error` in the body, such as the current visualization on a 409. */
  extra?: Record<string, unknown>;
  constructor(status: number, code: string, message: string, extra?: Record<string, unknown>) {
    super(message);
    this.status = status;
    this.code = code;
    this.extra = extra;
  }
}

export const notFound = () => new HttpError(404, 'not_found', 'Not found.');
export const badRequest = (message: string) => new HttpError(400, 'invalid', message);
export const unauthorized = (message = 'Please sign in.') => new HttpError(401, 'unauthorized', message);
export const forbidden = (message: string) => new HttpError(403, 'forbidden', message);

function classify(err: any): HttpError | null {
  if (err instanceof HttpError) return err;
  if (VizError && err instanceof VizError) return new HttpError(400, 'viz_error', err.message);
  if (err instanceof ZodError) {
    const first = err.issues[0];
    return badRequest(first ? `${first.path.join('.') || 'Request'}: ${first.message}` : 'Some fields are not valid.');
  }
  if (err instanceof multer.MulterError) {
    return err.code === 'LIMIT_FILE_SIZE'
      ? new HttpError(413, 'too_large', 'That file is too large.')
      : badRequest('The upload was not understood. Send one file in the field "file".');
  }
  // The sender hung up partway through an upload.
  if (err?.message === 'Request aborted') return new HttpError(400, 'invalid', 'The upload was cut off.');
  if (err?.type === 'entity.too.large') return new HttpError(413, 'too_large', 'The request is too large.');
  if (err?.code === '23505') return new HttpError(409, 'conflict', 'That value is already in use.');
  if (err?.code === '23503') return badRequest('It refers to something that does not exist, or is still in use.');
  // Text that Postgres cannot store, such as a NUL character.
  if (err?.code === '22021' || err?.code === '22P05') return badRequest('The text contains characters that cannot be stored.');
  const status = err?.status ?? err?.statusCode;
  if (status >= 400 && status < 500) return new HttpError(status, 'invalid', 'The request was not understood.');
  return null;
}

export const errorHandler: ErrorRequestHandler = (err, _req, res, next) => {
  if (res.headersSent) return next(err);
  const known = classify(err);
  // Only the message and stack: database errors can carry row values in other properties.
  if (!known) console.error(err instanceof Error ? err.stack : String(err));
  const { status, code, message, extra } = known ?? new HttpError(500, 'error', 'Something went wrong.');
  // A browser is never to keep a failure, whatever the route meant for its answer.
  res.setHeader('Cache-Control', 'no-store');
  res.removeHeader('ETag');
  res.status(status).json({ error: { code, message }, ...extra });
};
