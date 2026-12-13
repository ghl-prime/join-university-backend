import { z } from 'zod';

import type { CheckOutput } from '../visibility.types.js';
import { UnexpectedResponseError } from './errors.js';

const rowSchema = z.object({
  Query: z.string().optional(),
  Impressions: z.number().default(0),
  Clicks: z.number().default(0),
  AvgImpressionPosition: z.number().optional(),
  AvgClickPosition: z.number().optional(),
  Date: z.string().optional(),
});
export type BingQueryRow = z.infer<typeof rowSchema>;

const responseSchema = z.object({ d: z.array(rowSchema).optional() });

const round = (value: number, digits: number): number => {
  const f = 10 ** digits;
  return Math.round(value * f) / f;
};

/** Bing returns dates as "/Date(1700000000000)/" (ms since epoch). */
export const parseBingDate = (value: string | undefined): number | null => {
  const match = /\/Date\((-?\d+)(?:[+-]\d+)?\)\//.exec(value ?? '');
  return match ? Number(match[1]) : null;
};

export const parseBingRows = (payload: unknown): BingQueryRow[] => {
  const parsed = responseSchema.safeParse(payload);
  if (!parsed.success)
    throw new UnexpectedResponseError('Bing Webmaster returned an unexpected response shape');
  return parsed.data.d ?? [];
};

/**
 * Aggregates the site's Bing query statistics for queries containing `keyword` (case-insensitive) since `sinceMs`.
 * Like Search Console this is impression data, not an answer. Position = impression-weighted average impression
 * position, null without impressions.
 */
export const summariseBingRows = (
  rows: readonly BingQueryRow[],
  keyword: string,
  sinceMs: number,
): CheckOutput => {
  const needle = keyword.trim().toLowerCase();
  const matching = rows.filter((r) => {
    if (!needle || !(r.Query ?? '').toLowerCase().includes(needle)) return false;
    const at = parseBingDate(r.Date);
    return at === null || at >= sinceMs;
  });
  const impressions = matching.reduce((s, r) => s + r.Impressions, 0);
  const clicks = matching.reduce((s, r) => s + r.Clicks, 0);
  const weighted = matching.reduce((s, r) => s + (r.AvgImpressionPosition ?? 0) * r.Impressions, 0);
  const hasPosition = impressions > 0 && matching.some((r) => r.AvgImpressionPosition !== undefined);
  const avgPosition = hasPosition ? round(weighted / impressions, 1) : null;
  return {
    mentioned: impressions > 0,
    position: avgPosition,
    matchedBy: [],
    citations: [],
    competitors: [],
    snippet: '',
    metrics: {
      clicks,
      impressions,
      ctr: impressions > 0 ? round(clicks / impressions, 4) : 0,
      ...(avgPosition !== null ? { avgPosition } : {}),
      matchingQueries: new Set(matching.map((r) => (r.Query ?? '').toLowerCase())).size,
    },
  };
};
