import type { Request, RequestHandler } from 'express';
import { ipKeyGenerator, rateLimit } from 'express-rate-limit';
import helmet from 'helmet';
import type { Config } from '../config';
import { HttpError } from './errors';

export const headers = (config: Config) =>
  helmet({
    contentSecurityPolicy: {
      useDefaults: false,
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        // Charts set inline styles.
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", 'data:', 'blob:'],
        fontSrc: ["'self'", 'data:'],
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

/** A page on another site can't set this header without a CORS preflight, which we never allow. */
export const requireAppHeader: RequestHandler = (req, _res, next) => {
  if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method) && req.headers['x-requested-with'] !== 'vizpilot') {
    throw new HttpError(403, 'bad_origin', 'This request came from somewhere unexpected.');
  }
  next();
};

export const addressKey = (req: Request) => ipKeyGenerator(req.ip ?? '');

export function limiter(limit: number, windowMs: number, options: { key?: (req: Request) => string; failuresOnly?: boolean } = {}) {
  return rateLimit({
    limit,
    windowMs,
    keyGenerator: options.key ?? addressKey,
    skipSuccessfulRequests: options.failuresOnly ?? false,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler: () => {
      throw new HttpError(429, 'too_many', 'Too many requests. Please wait a moment and try again.');
    },
  });
}
