import { z } from 'zod';

import {
  idParams,
  imageAsset,
  pagination,
  searchTerm,
  seoFields,
  slug,
  slugParams,
} from '@/core/validation/common.js';

export const BLOG_STATUSES = ['draft', 'published'] as const;
export const BLOG_SOURCES = ['manual', 'wordpress', 'aiblogwrite'] as const;

/**
 * Blog post. `content` is HTML (sanitised on save). Field mapping from the source backend: description → excerpt,
 * image/imageAlt → coverImage, authorName → author, status Published/Draft → published/draft,
 * seoTitle/seoDescription → seo.metaTitle/seo.metaDescription, legacyPath → legacyUrl.
 */
export const blogFields = z.object({
  slug,
  title: z.string().trim().min(1).max(300),
  excerpt: z.string().trim().max(1000).optional(),
  content: z.string().max(500_000).optional(),
  coverImage: imageAsset.nullable().optional(),
  author: z.string().trim().max(120).optional(),
  category: z.string().trim().max(120).optional(),
  tags: z.array(z.string().trim().min(1).max(60)).max(30).optional(),
  status: z.enum(BLOG_STATUSES).optional(),
  /** ISO date; set automatically the first time a post is published. */
  publishedAt: z.coerce.date().nullable().optional(),
  seo: seoFields.partial().optional(),
  /** FAQPage JSON-LD (as JSON text) from AIBlogWrite. */
  faqJsonLd: z.string().max(50_000).optional(),
});
export type BlogInput = z.infer<typeof blogFields>;

/** Seed/import shape: a post plus where it came from. */
export const blogImportFields = blogFields.extend({
  source: z.enum(BLOG_SOURCES).optional(),
  legacyUrl: z.url().optional(),
});
export type BlogImportInput = z.infer<typeof blogImportFields>;

export const blogSchemas = {
  publicList: {
    query: pagination(12, 100).extend({
      search: searchTerm,
      tag: z.string().trim().max(60).optional(),
      category: z.string().trim().max(120).optional(),
    }),
  },
  publicBySlug: { params: slugParams },
  adminList: {
    query: pagination(25, 100).extend({
      search: searchTerm,
      status: z.enum(BLOG_STATUSES).optional(),
      source: z.enum(BLOG_SOURCES).optional(),
      category: z.string().trim().max(120).optional(),
      sort: z.enum(['updated', '-updated', 'title', '-title', 'published', '-published']).default('-updated'),
    }),
  },
  byId: { params: idParams },
  create: { body: blogFields.extend({ slug: slug.optional() }).strict() },
  update: {
    params: idParams,
    body: blogFields
      .partial()
      .strict()
      .refine((v) => Object.keys(v).length > 0, 'Nothing to update'),
  },
};
