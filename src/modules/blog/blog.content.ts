import { plainText, readingMinutesOf, sanitizeRichText } from '@/core/utils/sanitize-html.js';

import type { BlogImportInput } from './blog.schema.js';

/** Clean HTML, reading time, excerpt fallback, first publish date. */
export const prepareBlogPost = <T extends Partial<BlogImportInput>>(
  input: T,
  existing?: { status?: string | null; publishedAt?: Date | null },
) => {
  const next: T & { readingMinutes?: number } = { ...input };
  if (typeof input.content === 'string') {
    next.content = sanitizeRichText(input.content);
    next.readingMinutes = readingMinutesOf(next.content);
    if (!input.excerpt && !existing) {
      const text = plainText(next.content);
      next.excerpt = text.length > 220 ? `${text.slice(0, 217).trimEnd()}…` : text;
    }
  }
  const publishing =
    input.status === 'published' && (existing?.status !== 'published' || !existing.publishedAt);
  if (publishing && !input.publishedAt) next.publishedAt = existing?.publishedAt ?? new Date();
  return next;
};
