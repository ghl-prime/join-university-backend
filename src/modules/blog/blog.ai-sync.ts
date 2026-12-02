import { z } from 'zod';

import { env } from '@/config/env.js';
import { AppError } from '@/core/http/app-error.js';
import { readingMinutesOf, sanitizeRichText } from '@/core/utils/sanitize-html.js';

import { Blog, BlogAiDismissed } from './blog.model.js';
import { blogService } from './blog.service.js';

/**
 * AIBlogWrite import, ported from the source backend. Disabled unless AIBLOGWRITE_DOMAIN is set. New posts arrive as
 * drafts; a post edited here (locallyEdited) is never overwritten; one deleted here is not re-imported. Unlike the
 * source, images are linked rather than copied into the media library.
 */
const summarySchema = z.object({ slug: z.string(), title: z.string() });
const listSchema = z.object({ posts: z.array(summarySchema).default([]), pages: z.number().default(1) });
const postSchema = z.object({
  post: z
    .object({
      slug: z.string(),
      title: z.string(),
      html: z.string().default(''),
      excerpt: z.string().optional(),
      image: z.string().optional(),
      imageAlt: z.string().optional(),
      category: z.string().optional(),
      tags: z.array(z.string()).optional(),
      date: z.string().optional(),
      updated: z.string().optional(),
      metaTitle: z.string().optional(),
      metaDescription: z.string().optional(),
      faqJsonLd: z.string().optional(),
      minutes: z.number().optional(),
      author: z.object({ name: z.string().optional() }).nullable().optional(),
    })
    .optional(),
});

export const isAiSyncEnabled = (): boolean => Boolean(env.AIBLOGWRITE_DOMAIN);

const read = async <T>(query: string, schema: z.ZodType<T>): Promise<T | null> => {
  const domain = env.AIBLOGWRITE_DOMAIN ?? '';
  const url = `${env.AIBLOGWRITE_SERVER.replace(/\/+$/, '')}/api/blog?domain=${encodeURIComponent(domain)}&${query}`;
  const response = await fetch(url, { signal: AbortSignal.timeout(15_000) });
  if (response.status === 404) return null;
  if (!response.ok) throw new AppError(502, `AIBlogWrite answered ${response.status}`);
  return schema.parse(await response.json());
};

export const syncAiPosts = async (userId: string) => {
  if (!isAiSyncEnabled()) throw new AppError(503, 'AIBlogWrite is not configured (set AIBLOGWRITE_DOMAIN)');
  const result = { connected: true, created: 0, updated: 0, unchanged: 0, skipped: 0 };

  const summaries: Array<z.infer<typeof summarySchema>> = [];
  for (let page = 1; page <= 20; page += 1) {
    const data = await read(`page=${page}`, listSchema);
    if (!data) {
      if (page === 1) return { ...result, connected: false };
      break;
    }
    summaries.push(...data.posts);
    if (page >= data.pages) break;
  }

  const dismissed = new Set(
    (await BlogAiDismissed.find().select('externalSlug').lean()).map((d) => d.externalSlug),
  );
  for (const summary of summaries) {
    if (dismissed.has(summary.slug)) {
      result.skipped += 1;
      continue;
    }
    const existing = await Blog.findOne({ source: 'aiblogwrite', externalSlug: summary.slug });
    if (existing?.locallyEdited) {
      result.unchanged += 1;
      continue;
    }
    const post = (await read(`slug=${encodeURIComponent(summary.slug)}`, postSchema))?.post;
    if (!post?.html) {
      result.skipped += 1;
      continue;
    }
    const version = post.updated ?? post.date ?? '';
    if (existing && existing.externalUpdated === version) {
      result.unchanged += 1;
      continue;
    }
    const content = sanitizeRichText(post.html);
    const fields = {
      title: post.title,
      content,
      readingMinutes: post.minutes ?? readingMinutesOf(content),
      excerpt: post.excerpt ?? '',
      ...(post.image ? { coverImage: { src: post.image, alt: post.imageAlt ?? post.title } } : {}),
      category: post.category ?? '',
      tags: (post.tags ?? []).slice(0, 30),
      seo: { metaTitle: post.metaTitle, metaDescription: post.metaDescription, robotsIndex: true },
      faqJsonLd: post.faqJsonLd,
      author: post.author?.name ?? 'Join University Team',
      externalUpdated: version,
    };
    if (existing) {
      existing.set(fields);
      await existing.save();
      result.updated += 1;
    } else {
      await Blog.create({
        ...fields,
        slug: await blogService.uniqueSlug(post.slug || post.title),
        status: 'draft',
        publishedAt: null,
        source: 'aiblogwrite',
        externalSlug: summary.slug,
        createdBy: userId,
      });
      result.created += 1;
    }
  }
  return result;
};
