import { z } from 'zod';

import { MAX_CITATIONS, MAX_COMPETITORS, MAX_SNIPPET_LENGTH } from '../visibility.constants.js';
import type { CheckOutput } from '../visibility.types.js';
import { competitorsFromUrls } from './competitors.js';
import { type BusinessProfile, isSameSite, normaliseUrl } from './domain.js';
import { UnexpectedResponseError } from './errors.js';
import { truncate } from './text.js';

const responseSchema = z.object({
  web: z
    .object({
      results: z
        .array(
          z.object({
            url: z.string().optional(),
            title: z.string().optional(),
            description: z.string().optional(),
          }),
        )
        .optional(),
    })
    .optional(),
});

/**
 * Organic web results: the rank is the 1-based index of the first result on the business domain (subdomains
 * included). Absent from the returned results = not mentioned, position null.
 */
export const parseBraveResponse = (payload: unknown, profile: BusinessProfile): CheckOutput => {
  const parsed = responseSchema.safeParse(payload);
  if (!parsed.success) throw new UnexpectedResponseError('Search API returned an unexpected response shape');
  const results = (parsed.data.web?.results ?? []).filter((r) => r.url);
  const urls = results.map((r) => r.url ?? '');
  const index = results.findIndex((r) => {
    const n = normaliseUrl(r.url ?? '');
    return n !== null && isSameSite(n.host, profile.domain);
  });
  const hit = index >= 0 ? results[index] : undefined;
  return {
    mentioned: index >= 0,
    position: index >= 0 ? index + 1 : null,
    matchedBy: index >= 0 ? ['citation'] : [],
    citations: urls.slice(0, MAX_CITATIONS),
    competitors: competitorsFromUrls(urls.slice(0, 10), profile).slice(0, MAX_COMPETITORS),
    snippet: truncate(hit ? `${hit.title ?? ''} - ${hit.description ?? ''}` : '', MAX_SNIPPET_LENGTH),
    metrics: { resultsReturned: results.length },
  };
};
