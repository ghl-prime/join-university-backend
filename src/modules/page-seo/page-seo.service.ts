import type { FilterQuery } from 'mongoose';

import { AppError } from '@/core/http/app-error.js';
import { containsRegex, pageMeta } from '@/core/utils/text.js';
import { revalidateFrontend } from '@/services/revalidate.js';
import { Blog } from '@/modules/blog/blog.model.js';
import { Course } from '@/modules/courses/course.model.js';

import { PageSeo, type PageSeoRecord } from './page-seo.model.js';
import { type PageSeoInput, SEO_TYPES } from './page-seo.schema.js';

type SeoType = (typeof SEO_TYPES)[number];

const SITE_NAME = 'Join University';
const PUBLIC_FIELDS = '-updatedBy -createdAt -isActive';

const revalidate = (path: string) => {
  revalidateFrontend({ paths: [path], tags: [`seo:${path}`] });
};

/**
 * SEO for one route. For `/course/<slug>` and `/blog/<slug>` without an explicit row, it is derived from the course or
 * post itself, so new content gets sensible metadata without an extra admin step.
 */
const getByPath = async (path: string, locale: string) => {
  const row = await PageSeo.findOne({ pageSlug: path, locale, isActive: true }).select(PUBLIC_FIELDS).lean();
  if (row) return row;

  const courseSlug = /^\/course\/([a-z0-9-]+)$/.exec(path)?.[1];
  if (courseSlug) {
    const doc = await Course.findOne({ slug: courseSlug, isPublished: true })
      .select('title description image seo category')
      .lean();
    if (doc) {
      return {
        pageSlug: path,
        locale,
        metaTitle: doc.seo?.metaTitle ?? `${doc.title} | ${SITE_NAME}`,
        metaDescription: doc.seo?.metaDescription ?? doc.description ?? `${doc.title}, ${doc.category}.`,
        canonicalUrl: doc.seo?.canonicalUrl ?? path,
        robotsIndex: doc.seo?.robotsIndex ?? true,
        robotsFollow: true,
        ogTitle: doc.title,
        ogImageUrl: doc.seo?.ogImageUrl ?? doc.image?.src,
        ogType: 'website',
        derived: true,
      };
    }
  }

  const postSlug = /^\/blog\/([a-z0-9-]+)$/.exec(path)?.[1];
  if (postSlug) {
    const doc = await Blog.findOne({ slug: postSlug, status: 'published' })
      .select('title excerpt coverImage seo')
      .lean();
    if (doc) {
      return {
        pageSlug: path,
        locale,
        metaTitle: doc.seo?.metaTitle ?? `${doc.title} | ${SITE_NAME}`,
        metaDescription: doc.seo?.metaDescription ?? doc.excerpt,
        canonicalUrl: doc.seo?.canonicalUrl ?? path,
        robotsIndex: doc.seo?.robotsIndex ?? true,
        robotsFollow: true,
        ogTitle: doc.title,
        ogImageUrl: doc.seo?.ogImageUrl ?? doc.coverImage?.src,
        ogType: 'article',
        derived: true,
      };
    }
  }
  throw AppError.notFound('SEO entry');
};

interface SitemapEntry {
  path: string;
  lastModified: Date;
  changeFrequency: string;
  priority: number;
}

/** Everything the frontend's sitemap.ts needs: routes with SEO rows plus every published course and post. */
const sitemap = async (): Promise<SitemapEntry[]> => {
  const [rows, hidden, courses, posts] = await Promise.all([
    PageSeo.find({ isActive: true, sitemapEnabled: true, robotsIndex: true, locale: 'en' })
      .select('pageSlug sitemapPriority sitemapChangeFrequency updatedAt')
      .lean(),
    // Routes saved as noindex must not come back through the course / post loops below.
    PageSeo.find({ isActive: true, robotsIndex: false, locale: 'en' }).select('pageSlug').lean(),
    Course.find({ isPublished: true }).select('slug updatedAt seo').lean(),
    Blog.find({ status: 'published', publishedAt: { $lte: new Date() } })
      .select('slug updatedAt seo')
      .lean(),
  ]);
  const entries = new Map<string, SitemapEntry>();
  for (const row of rows) {
    entries.set(row.pageSlug, {
      path: row.pageSlug,
      lastModified: row.updatedAt,
      changeFrequency: row.sitemapChangeFrequency,
      priority: row.sitemapPriority,
    });
  }
  const noindex = new Set(hidden.map((row) => row.pageSlug));
  for (const course of courses) {
    const path = `/course/${course.slug}`;
    if (noindex.has(path) || course.seo?.robotsIndex === false) continue;
    const existing = entries.get(path);
    entries.set(
      path,
      existing
        ? { ...existing, lastModified: course.updatedAt }
        : { path, lastModified: course.updatedAt, changeFrequency: 'monthly', priority: 0.7 },
    );
  }
  for (const post of posts) {
    const path = `/blog/${post.slug}`;
    if (noindex.has(path) || post.seo?.robotsIndex === false) continue;
    if (!entries.has(path)) {
      entries.set(path, { path, lastModified: post.updatedAt, changeFrequency: 'yearly', priority: 0.5 });
    }
  }
  return [...entries.values()].sort((a, b) => b.priority - a.priority || a.path.localeCompare(b.path));
};

/** `pageSlug` patterns of the route kinds (static pages are everything else). */
const TYPE_PATTERNS = {
  course: /^\/course\//,
  'course-category': /^\/courses\/category\//,
  blog: /^\/blog\/./,
} as const;
const OTHER_PAGES = new RegExp(
  Object.values(TYPE_PATTERNS)
    .map((pattern) => pattern.source)
    .join('|'),
);

const typeFilter = (type?: SeoType): FilterQuery<PageSeoRecord> => {
  if (!type) return {};
  if (type === 'page') return { pageSlug: { $not: OTHER_PAGES } };
  return { pageSlug: TYPE_PATTERNS[type] };
};

const listAdmin = async (query: {
  page: number;
  limit: number;
  search?: string;
  isActive?: boolean;
  type?: SeoType;
  locale?: string;
  indexable?: boolean;
}) => {
  const filter: FilterQuery<PageSeoRecord> = {
    ...typeFilter(query.type),
    ...(query.locale ? { locale: query.locale } : {}),
    ...(query.indexable === undefined ? {} : { robotsIndex: query.indexable }),
    ...(query.isActive !== undefined ? { isActive: query.isActive } : {}),
    ...(query.search
      ? {
          $or: [
            { pageSlug: containsRegex(query.search) },
            { metaTitle: containsRegex(query.search) },
            { pageTitle: containsRegex(query.search) },
          ],
        }
      : {}),
  };
  const [data, total, ...typeCounts] = await Promise.all([
    PageSeo.find(filter)
      .sort({ pageSlug: 1 })
      .skip((query.page - 1) * query.limit)
      .limit(query.limit)
      .lean(),
    PageSeo.countDocuments(filter),
    ...SEO_TYPES.map((type) => PageSeo.countDocuments(typeFilter(type))),
  ]);
  const types = Object.fromEntries(SEO_TYPES.map((type, index) => [type, typeCounts[index] ?? 0]));
  return { data, meta: { ...pageMeta(query.page, query.limit, total), types } };
};

const getById = async (id: string) => {
  const row = await PageSeo.findById(id).lean();
  if (!row) throw AppError.notFound('SEO entry');
  return row;
};

const create = async (input: PageSeoInput, userId: string) => {
  const row = await PageSeo.create({ ...input, updatedBy: userId });
  revalidate(row.pageSlug);
  return row.toObject();
};

const update = async (id: string, input: Partial<PageSeoInput>, userId: string) => {
  const row = await PageSeo.findById(id);
  if (!row) throw AppError.notFound('SEO entry');
  const previousPath = row.pageSlug;
  row.set({ ...input, updatedBy: userId });
  await row.save();
  revalidate(previousPath);
  if (row.pageSlug !== previousPath) revalidate(row.pageSlug);
  return row.toObject();
};

const remove = async (id: string) => {
  const row = await PageSeo.findByIdAndDelete(id);
  if (!row) throw AppError.notFound('SEO entry');
  revalidate(row.pageSlug);
};

const triggerRevalidate = async (id: string) => {
  const row = await PageSeo.findById(id).select('pageSlug').lean();
  if (!row) throw AppError.notFound('SEO entry');
  revalidate(row.pageSlug);
  return { path: row.pageSlug };
};

export const pageSeoService = {
  getByPath,
  sitemap,
  listAdmin,
  getById,
  create,
  update,
  remove,
  triggerRevalidate,
};
