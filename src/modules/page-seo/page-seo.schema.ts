import { z } from 'zod';

import { idParams, imageSrc, pagination, queryBool, searchTerm, sitePath } from '@/core/validation/common.js';

export const CHANGE_FREQUENCIES = [
  'always',
  'hourly',
  'daily',
  'weekly',
  'monthly',
  'yearly',
  'never',
] as const;
export const TWITTER_CARDS = ['summary', 'summary_large_image'] as const;
/** Kinds of route a SEO row belongs to (derived from `pageSlug`), for the admin list filter. */
export const SEO_TYPES = ['page', 'course', 'course-category', 'blog'] as const;

/**
 * SEO per route. Field names follow the source backend's PageSeo model (pageSlug, metaTitle, metaDescription,
 * canonicalUrl, robotsIndex/robotsFollow, og*, twitter*, jsonLd, sitemap*) so the existing SEO admin UI concepts carry
 * over. `pageSlug` is the site path (`/`, `/about-us`, `/course/<slug>`). `metaTitle` is the full <title>.
 */
export const pageSeoFields = z.object({
  pageSlug: sitePath,
  locale: z.string().trim().min(2).max(10).optional(),
  pageTitle: z.string().trim().max(200).optional(),
  metaTitle: z.string().trim().min(1).max(200),
  metaDescription: z.string().trim().max(320).optional(),
  metaKeywords: z.string().trim().max(500).optional(),
  canonicalUrl: z.string().trim().max(500).optional(),
  robotsIndex: z.boolean().optional(),
  robotsFollow: z.boolean().optional(),
  ogTitle: z.string().trim().max(200).optional(),
  ogDescription: z.string().trim().max(320).optional(),
  ogImageUrl: imageSrc.optional(),
  ogImageAlt: z.string().trim().max(300).optional(),
  ogType: z.string().trim().max(40).optional(),
  twitterCard: z.enum(TWITTER_CARDS).optional(),
  twitterTitle: z.string().trim().max(200).optional(),
  twitterDescription: z.string().trim().max(320).optional(),
  twitterImageUrl: imageSrc.optional(),
  /** Extra JSON-LD objects; each becomes its own <script type="application/ld+json">. */
  jsonLd: z.array(z.record(z.string(), z.unknown())).max(20).optional(),
  /** Alternate-language versions: `<link rel="alternate" hreflang="locale" href="href">`. */
  hreflang: z
    .array(z.object({ locale: z.string().trim().min(2).max(20), href: z.string().trim().min(1).max(500) }))
    .max(30)
    .optional(),
  sitemapEnabled: z.boolean().optional(),
  sitemapPriority: z.number().min(0).max(1).optional(),
  sitemapChangeFrequency: z.enum(CHANGE_FREQUENCIES).optional(),
  isActive: z.boolean().optional(),
});
export type PageSeoInput = z.infer<typeof pageSeoFields>;

export const pageSeoSchemas = {
  byPath: {
    query: z.object({ path: sitePath, locale: z.string().trim().max(10).default('en') }),
  },
  adminList: {
    query: pagination(100, 500).extend({
      search: searchTerm,
      isActive: queryBool.optional(),
      type: z.enum(SEO_TYPES).optional(),
      locale: z.string().trim().max(10).optional(),
      /** Rows that are (true) / are not (false) indexable by search engines. */
      indexable: queryBool.optional(),
    }),
  },
  byId: { params: idParams },
  create: { body: pageSeoFields.strict() },
  update: {
    params: idParams,
    body: pageSeoFields
      .partial()
      .strict()
      .refine((v) => Object.keys(v).length > 0, 'Nothing to update'),
  },
};
