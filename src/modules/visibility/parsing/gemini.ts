import { z } from 'zod';

import { MAX_CITATIONS, MAX_COMPETITORS, MAX_SNIPPET_LENGTH } from '../visibility.constants.js';
import type { CheckOutput } from '../visibility.types.js';
import { competitorsFromLists, competitorsFromUrls, mergeCompetitors } from './competitors.js';
import { type BusinessProfile, normaliseHost } from './domain.js';
import { UnexpectedResponseError } from './errors.js';
import { detectMention } from './mentions.js';
import { extractRank } from './rank.js';
import { truncate } from './text.js';

const responseSchema = z.object({
  candidates: z
    .array(
      z.object({
        content: z
          .object({ parts: z.array(z.object({ text: z.string().optional() })).optional() })
          .optional(),
        groundingMetadata: z
          .object({
            groundingChunks: z
              .array(
                z.object({
                  web: z.object({ uri: z.string().optional(), title: z.string().optional() }).optional(),
                }),
              )
              .optional(),
            webSearchQueries: z.array(z.string()).optional(),
          })
          .optional(),
        finishReason: z.string().optional(),
      }),
    )
    .optional(),
  promptFeedback: z.object({ blockReason: z.string().optional() }).optional(),
});

const GROUNDING_REDIRECT_HOST = 'vertexaisearch.cloud.google.com';

/**
 * Grounding chunks usually point at a Google redirect URL whose `title` is the source's domain; resolve that to a
 * citable URL so domain comparison works.
 */
const chunkToUrl = (uri: string | undefined, title: string | undefined): string | null => {
  if (uri) {
    const host = normaliseHost(uri);
    if (host && host !== GROUNDING_REDIRECT_HOST) return uri;
  }
  if (title) {
    const host = normaliseHost(title);
    if (host && /^[a-z0-9.-]+$/i.test(title.trim())) return `https://${host}`;
  }
  return null;
};

/** Parses a Gemini `generateContent` response made with the `google_search` grounding tool. */
export const parseGeminiResponse = (payload: unknown, profile: BusinessProfile): CheckOutput => {
  const parsed = responseSchema.safeParse(payload);
  if (!parsed.success) throw new UnexpectedResponseError('Gemini returned an unexpected response shape');
  const candidate = parsed.data.candidates?.[0];
  const text = (candidate?.content?.parts ?? [])
    .map((part) => part.text ?? '')
    .join('\n')
    .trim();
  const citations = [
    ...new Set(
      (candidate?.groundingMetadata?.groundingChunks ?? [])
        .map((chunk) => chunkToUrl(chunk.web?.uri, chunk.web?.title))
        .filter((url): url is string => url !== null),
    ),
  ].slice(0, MAX_CITATIONS);

  const mention = detectMention(text, citations, profile);
  return {
    mentioned: mention.mentioned,
    position: mention.mentioned ? extractRank(text, profile) : null,
    matchedBy: mention.matchedBy,
    citations,
    competitors: mergeCompetitors(
      competitorsFromLists(text, profile),
      competitorsFromUrls(citations, profile),
    ).slice(0, MAX_COMPETITORS),
    snippet: truncate(text, MAX_SNIPPET_LENGTH),
    metrics: {
      groundedSources: citations.length,
      searchQueries: candidate?.groundingMetadata?.webSearchQueries?.length ?? 0,
      ...(parsed.data.promptFeedback?.blockReason
        ? { blockReason: parsed.data.promptFeedback.blockReason }
        : {}),
    },
  };
};
