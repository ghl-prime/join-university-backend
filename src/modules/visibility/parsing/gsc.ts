import { z } from 'zod';

import type { CheckOutput } from '../visibility.types.js';
import { UnexpectedResponseError } from './errors.js';

const responseSchema = z.object({
  rows: z
    .array(
      z.object({
        keys: z.array(z.string()).optional(),
        clicks: z.number().default(0),
        impressions: z.number().default(0),
        ctr: z.number().optional(),
        position: z.number().optional(),
      }),
    )
    .optional(),
});

const round = (value: number, digits: number): number => {
  const f = 10 ** digits;
  return Math.round(value * f) / f;
};

/**
 * Search Console `searchAnalytics.query` rows (dimension: query) for queries containing the tracked keyword.
 * This is first-party impression data, not an answer: mentioned = the site had impressions, position = the
 * impression-weighted average position (a real, fractional metric), null when there were no impressions.
 */
export const parseGscResponse = (
  payload: unknown,
  period: { startDate: string; endDate: string },
): CheckOutput => {
  const parsed = responseSchema.safeParse(payload);
  if (!parsed.success)
    throw new UnexpectedResponseError('Search Console returned an unexpected response shape');
  const rows = parsed.data.rows ?? [];
  const impressions = rows.reduce((sum, r) => sum + r.impressions, 0);
  const clicks = rows.reduce((sum, r) => sum + r.clicks, 0);
  const weighted = rows.reduce((sum, r) => sum + (r.position ?? 0) * r.impressions, 0);
  const hasPosition = impressions > 0 && rows.some((r) => r.position !== undefined);
  const avgPosition = hasPosition ? round(weighted / impressions, 1) : null;
  const topQueries = [...rows]
    .sort((a, b) => b.impressions - a.impressions)
    .slice(0, 5)
    .map((r) => ({
      query: r.keys?.[0] ?? '',
      clicks: r.clicks,
      impressions: r.impressions,
      position: r.position === undefined ? null : round(r.position, 1),
    }));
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
      matchingQueries: rows.length,
      topQueries,
      startDate: period.startDate,
      endDate: period.endDate,
    },
  };
};
