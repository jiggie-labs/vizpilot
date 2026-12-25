import type { Request, RequestHandler, Response } from 'express';
import { ipKeyGenerator, rateLimit } from 'express-rate-limit';
import helmet from 'helmet';
import type { Config } from '../config';
import type { Db } from '../db';
import { HttpError } from './errors';
import { DbLimitStore } from './limit-store';

export const headers = (config: Config) =>
  helmet({
    contentSecurityPolicy: {
      useDefaults: false,
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        // Observable Plot draws each chart with a <style> element and style attributes, so both kinds stay allowed. No
        // markup from data is ever parsed, and the other directives leave a style nowhere to send anything.
        styleSrc: ["'self'"],
        styleSrcElem: ["'self'", "'unsafe-inline'"],
        styleSrcAttr: ["'unsafe-inline'"],
        scriptSrcAttr: ["'none'"],
        imgSrc: ["'self'", 'data:', 'blob:'],
        fontSrc: ["'self'"],
        workerSrc: ["'none'"],
        frameSrc: ["'none'"],
        mediaSrc: ["'none'"],
        connectSrc: ["'self'"],
        objectSrc: ["'none'"],
        baseUri: ["'self'"],
        formAction: ["'self'"],
        frameAncestors: ["'none'"],
        ...(config.production && { upgradeInsecureRequests: [] }),
      },
    },
    strictTransportSecurity: config.production,
    referrerPolicy: { policy: 'no-referrer' },
  });

/** Helmet has no setting for this one. Nothing here uses any of these. */
export const permissions: RequestHandler = (_req, res, next) => {
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=(), usb=(), browsing-topics=()');
  next();
};

/** A page on another site can't set this header without a CORS preflight, which we never allow. */
export const requireAppHeader: RequestHandler = (req, _res, next) => {
  if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method) && req.headers['x-requested-with'] !== 'vizpilot') {
    throw new HttpError(403, 'bad_origin', 'This request came from somewhere unexpected.');
  }
  next();
};

export const addressKey = (req: Request) => ipKeyGenerator(req.ip ?? '');

export type Limiter = (name: string, limit: number, windowMs: number, options?: {
  key?: (req: Request) => string;
  failuresOnly?: boolean;
  succeeded?: (status: number) => boolean;
  /** Answers a request over the limit, in place of the usual 429. */
  over?: (req: Request, res: Response) => void;
}) => RequestHandler;

/** Limits counted in the database. Each needs its own `name`: two limits with one name would share their counts. */
export function limiters({ db, config }: { db: Db; config: Config }): Limiter {
  return (name, limit, windowMs, options = {}) => rateLimit({
    limit,
    windowMs,
    store: new DbLimitStore(db, name, config.agents?.passKey ?? 'vizpilot'),
    keyGenerator: options.key ?? addressKey,
    skipSuccessfulRequests: options.failuresOnly ?? false,
    ...(options.succeeded && { requestWasSuccessful: (_req, res) => options.succeeded!(res.statusCode) }),
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler: (req, res) => {
      if (options.over) return options.over(req, res);
      throw new HttpError(429, 'too_many', 'Too many requests. Please wait a moment and try again.');
    },
  });
}
