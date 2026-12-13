import { env } from '@/config/env.js';
import { logger } from '@/core/logger.js';

/**
 * Asks the Next.js frontend to drop cached pages after content changes (on-demand ISR). Fire-and-forget: a failed
 * revalidation never fails the admin's save; pages still refresh on their next time-based revalidation.
 *
 * POST FRONTEND_REVALIDATE_URL  { paths: string[], tags: string[] }  with header `x-revalidate-secret`.
 */
export const revalidateFrontend = (input: { paths?: string[]; tags?: string[] }): void => {
  const url = env.FRONTEND_REVALIDATE_URL;
  const secret = env.FRONTEND_REVALIDATE_SECRET;
  if (!url || !secret) return;
  void fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-revalidate-secret': secret },
    body: JSON.stringify({ paths: input.paths ?? [], tags: input.tags ?? [] }),
    signal: AbortSignal.timeout(5000),
  })
    .then((response) => {
      if (!response.ok) logger.warn({ status: response.status }, 'Frontend revalidation was rejected');
    })
    .catch((error: unknown) => {
      logger.warn({ err: error }, 'Frontend revalidation failed');
    });
};
