import { rateLimit } from 'express-rate-limit';

import { env, isTest } from '@/config/env.js';
import { AppError } from '@/core/http/app-error.js';

/**
 * In-memory limiters (per process). Behind a load balancer with several instances, swap in a shared store
 * (e.g. rate-limit-redis) — the call sites stay the same.
 */
const windowMs = env.RATE_LIMIT_WINDOW_MINUTES * 60_000;

const limiter = (limit: number, message: string) =>
  rateLimit({
    windowMs,
    limit,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    skip: () => isTest,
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
export const apiLimiter = limiter(env.RATE_LIMIT_API_MAX, 'Too many requests. Please slow down.');
