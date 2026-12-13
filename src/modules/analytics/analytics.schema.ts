import { z } from 'zod';

/** Hard cap on a collected event (sendBeacon bodies are tiny). */
export const COLLECT_MAX_BYTES = 4096;
export const MAX_RANGE_DAYS = 400;
const DAY_MS = 86_400_000;

/**
 * Beacon payload from the website tracker. `url` is `location.pathname + location.search`; only utm_* parameters
 * survive normalisation. `referrer` is sent with the first pageview of a page load only.
 */
export const collectBody = z.strictObject({
  type: z.enum(['pageview', 'engagement']),
  url: z.string().trim().min(1).max(1000),
  title: z.string().trim().max(300).optional(),
  referrer: z.string().trim().max(1000).optional(),
  screenWidth: z.number().int().min(0).max(20_000).optional(),
  /** Engagement only: visible milliseconds on the page (capped at 4 hours). */
  durationMs: z.number().int().min(0).max(4 * 3_600_000).optional(),
});
export type CollectBody = z.infer<typeof collectBody>;

/** Server-to-server crawler hit from the website's proxy (Next.js middleware). */
export const crawlerBody = z.strictObject({
  userAgent: z.string().trim().min(1).max(1000),
  path: z.string().trim().min(1).max(1000),
});

const isoDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD');

export interface DateRange {
  from: Date;
  /** Exclusive end. */
  to: Date;
  days: number;
}

const startOfUtcDay = (date: Date) => new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));

/** Builds the range from `from`/`to` (inclusive days, UTC) or the last `days` days including today. */
export const resolveRange = (
  input: { from?: string; to?: string; days?: number },
  now: Date = new Date(),
): DateRange => {
  if (input.from && input.to) {
    const from = new Date(`${input.from}T00:00:00.000Z`);
    const to = new Date(new Date(`${input.to}T00:00:00.000Z`).getTime() + DAY_MS);
    return { from, to, days: Math.round((to.getTime() - from.getTime()) / DAY_MS) };
  }
  const days = input.days ?? 30;
  const to = new Date(startOfUtcDay(now).getTime() + DAY_MS);
  return { from: new Date(to.getTime() - days * DAY_MS), to, days };
};

export const rangeQuery = z
  .object({
    from: isoDay.optional(),
    to: isoDay.optional(),
    days: z.coerce.number().int().min(1).max(MAX_RANGE_DAYS).optional(),
    interval: z.enum(['day', 'hour']).optional(),
    limit: z.coerce.number().int().min(1).max(100).default(10),
  })
  .superRefine((value, ctx) => {
    if (Boolean(value.from) !== Boolean(value.to)) {
      ctx.addIssue({ code: 'custom', message: 'Send both from and to', path: ['from'] });
      return;
    }
    if (value.from && value.to) {
      const from = Date.parse(`${value.from}T00:00:00Z`);
      const to = Date.parse(`${value.to}T00:00:00Z`);
      if (Number.isNaN(from) || Number.isNaN(to)) ctx.addIssue({ code: 'custom', message: 'Invalid date', path: ['from'] });
      else if (to < from) ctx.addIssue({ code: 'custom', message: 'to must be on or after from', path: ['to'] });
      else if ((to - from) / DAY_MS + 1 > MAX_RANGE_DAYS)
        ctx.addIssue({ code: 'custom', message: `The range can be at most ${MAX_RANGE_DAYS} days`, path: ['to'] });
    }
  })
  .transform((value) => ({ ...resolveRange(value), interval: value.interval, limit: value.limit }));
export type RangeQuery = z.output<typeof rangeQuery>;

export const exportKind = z.enum(['daily', 'pages', 'sources', 'crawlers']).default('daily');
