import { timingSafeEqual } from 'node:crypto';

import type { Request } from 'express';
import { rateLimit } from 'express-rate-limit';

import { env, isTest } from '@/config/env.js';
import { AppError } from '@/core/http/app-error.js';

/**
 * In-memory limiters (per process). Behind a load balancer with several instances, swap in a shared store
 * (e.g. rate-limit-redis) — the call sites stay the same.
 */
const windowMs = env.RATE_LIMIT_WINDOW_MINUTES * 60_000;

/**
 * The website's own server (build-time prerendering, revalidation) sends `x-ju-internal` with the shared
 * FRONTEND_REVALIDATE_SECRET, so hundreds of page reads during `next build` are not throttled like one visitor.
 */
export function isInternalRequest(req: Request): boolean {
  const secret = env.FRONTEND_REVALIDATE_SECRET;
  const sent = req.get('x-ju-internal');
  if (!secret || !sent) return false;
  const a = Buffer.from(sent);
  const b = Buffer.from(secret);
  return a.length === b.length && timingSafeEqual(a, b);
}

const limiter = (limit: number, message: string, skipInternal = false) =>
  rateLimit({
    windowMs,
    limit,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    skip: (req) => isTest || (skipInternal && isInternalRequest(req)),
    handler: (_req, _res, next) => {
      next(new AppError(429, message));
    },
  });

/** Login, refresh, password reset. */
export const authLimiter = limiter(
  env.RATE_LIMIT_AUTH_MAX,
  'Too many attempts. Please wait a few minutes and try again.',
);

/** Public website forms (contact, career, generic forms). */
export const formsLimiter = limiter(
  env.RATE_LIMIT_FORMS_MAX,
  'Too many submissions. Please try again later.',
);

/** Coarse limit for the whole API. */
export const apiLimiter = limiter(env.RATE_LIMIT_API_MAX, 'Too many requests. Please slow down.', true);

/** Website analytics beacons (POST /analytics/collect); over the limit events are dropped silently (204). */
export const analyticsLimiter = rateLimit({
  windowMs,
  limit: env.RATE_LIMIT_ANALYTICS_MAX,
  standardHeaders: false,
  legacyHeaders: false,
  skip: () => isTest,
  handler: (_req, res) => {
    res.status(204).end();
  },
});
