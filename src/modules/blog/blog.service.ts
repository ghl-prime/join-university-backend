import type { FilterQuery } from 'mongoose';

import { AppError } from '@/core/http/app-error.js';
import { containsRegex, pageMeta, slugify } from '@/core/utils/text.js';
import { revalidateFrontend } from '@/services/revalidate.js';

import { prepareBlogPost } from './blog.content.js';
import { Blog, BlogAiDismissed, type BlogRecord } from './blog.model.js';
import type { BlogInput } from './blog.schema.js';

/** Listing fields (no body). */
const LIST_FIELDS = 'title slug excerpt coverImage author category tags publishedAt readingMinutes updatedAt';
const ADMIN_LIST_FIELDS = `${LIST_FIELDS} status source locallyEdited createdAt`;
const PUBLIC_EXCLUDE = '-createdBy -updatedBy -externalUpdated -externalSlug -locallyEdited';

const RESERVED_SLUGS = new Set(['page', 'tag', 'category', 'feed', 'rss']);

const assertUsableSlug = (slug: string) => {
  if (!slug) throw AppError.badRequest('The post needs a slug');
  if (/^\d+$/.test(slug))
    throw AppError.badRequest('A slug cannot be only numbers (it would clash with blog paging)');
  if (RESERVED_SLUGS.has(slug)) throw AppError.badRequest(`"${slug}" is reserved; choose another slug`);
};

const uniqueSlug = async (base: string, exceptId?: string): Promise<string> => {
  let root = slugify(base) || 'post';
  if (/^\d+$/.test(root) || RESERVED_SLUGS.has(root)) root = `post-${root}`;
  for (let n = 1; n < 500; n += 1) {
    const candidate = n === 1 ? root : `${root}-${n}`;
    const taken = await Blog.exists({ slug: candidate, ...(exceptId ? { _id: { $ne: exceptId } } : {}) });
    if (!taken) return candidate;
  }
  return `${root}-${Date.now()}`;
};

const revalidate = (slugs: string[]) => {
  revalidateFrontend({ paths: ['/', '/blog', ...slugs.map((s) => `/blog/${s}`)], tags: ['blog'] });
};

// ------------------------------------------------------------------------------------------- public

const listPublic = async (query: {
  page: number;
  limit: number;
  search?: string;
  tag?: string;
  category?: string;
}) => {
  const filter: FilterQuery<BlogRecord> = {
    status: 'published',
    publishedAt: { $lte: new Date() },
    ...(query.tag ? { tags: query.tag } : {}),
    ...(query.category ? { category: query.category } : {}),
    ...(query.search
      ? { $or: [{ title: containsRegex(query.search) }, { excerpt: containsRegex(query.search) }] }
      : {}),
  };
  const [data, total] = await Promise.all([
    Blog.find(filter)
      .select(LIST_FIELDS)
      .sort({ publishedAt: -1, _id: -1 })
      .skip((query.page - 1) * query.limit)
      .limit(query.limit)
      .lean(),
    Blog.countDocuments(filter),
  ]);
  return { data, meta: pageMeta(query.page, query.limit, total) };
};

const getPublicBySlug = async (slug: string) => {
  const post = await Blog.findOne({ slug, status: 'published', publishedAt: { $lte: new Date() } })
    .select(PUBLIC_EXCLUDE)
    .lean();
  if (!post) throw AppError.notFound('Post');
  return post;
};

/** Tags of published posts with counts (tag cloud / filters). */
const tags = () =>
  Blog.aggregate<{ tag: string; count: number }>([
    { $match: { status: 'published' } },
    { $unwind: '$tags' },
    { $group: { _id: '$tags', count: { $sum: 1 } } },
    { $sort: { count: -1, _id: 1 } },
    { $project: { _id: 0, tag: '$_id', count: 1 } },
  ]);

// -------------------------------------------------------------------------------------------- admin

const ADMIN_SORTS: Record<string, Record<string, 1 | -1>> = {
  updated: { updatedAt: 1, _id: 1 },
  '-updated': { updatedAt: -1, _id: -1 },
  title: { title: 1, _id: 1 },
  '-title': { title: -1, _id: 1 },
  published: { publishedAt: 1, _id: 1 },
  '-published': { publishedAt: -1, _id: -1 },
};

const listAdmin = async (query: {
  page: number;
  limit: number;
  search?: string;
  status?: BlogRecord['status'];
  source?: BlogRecord['source'];
  category?: string;
  sort: string;
}) => {
  const filter: FilterQuery<BlogRecord> = {
    ...(query.status ? { status: query.status } : {}),
    ...(query.source ? { source: query.source } : {}),
    ...(query.category ? { category: query.category } : {}),
    ...(query.search ? { title: containsRegex(query.search) } : {}),
  };
  const [data, total, counts] = await Promise.all([
    Blog.find(filter)
      .select(ADMIN_LIST_FIELDS)
      .sort(ADMIN_SORTS[query.sort] ?? ADMIN_SORTS['-updated'])
      .skip((query.page - 1) * query.limit)
      .limit(query.limit)
      .lean(),
    Blog.countDocuments(filter),
    Blog.aggregate<{ _id: string; count: number }>([{ $group: { _id: '$status', count: { $sum: 1 } } }]),
  ]);
  const totals = Object.fromEntries(counts.map((c) => [c._id, c.count]));
  return { data, meta: { ...pageMeta(query.page, query.limit, total), totals } };
};

/** Suggestions for the editor and filters: existing categories, tags and authors. */
const adminMeta = async () => {
  const distinct = async (field: 'category' | 'author') => {
    const rows = await Blog.aggregate<{ _id: string; count: number }>([
      { $match: { [field]: { $nin: [null, ''] } } },
      { $group: { _id: `$${field}`, count: { $sum: 1 } } },
      { $sort: { count: -1, _id: 1 } },
    ]);
    return rows.map((row) => ({ name: row._id, count: row.count }));
  };
  const [categories, authors, tags] = await Promise.all([
    distinct('category'),
    distinct('author'),
    Blog.aggregate<{ _id: string; count: number }>([
      { $unwind: '$tags' },
      { $group: { _id: '$tags', count: { $sum: 1 } } },
      { $sort: { count: -1, _id: 1 } },
      { $limit: 200 },
    ]),
  ]);
  return { categories, authors, tags: tags.map((row) => ({ name: row._id, count: row.count })) };
};

const getById = async (id: string) => {
  const post = await Blog.findById(id).lean();
  if (!post) throw AppError.notFound('Post');
  return post;
};

const create = async (input: Omit<BlogInput, 'slug'> & { slug?: string }, userId: string) => {
  const slug = input.slug ?? (await uniqueSlug(input.title));
  assertUsableSlug(slug);
  if (await Blog.exists({ slug })) throw AppError.conflict(`Another post already uses /blog/${slug}`);
  const post = await Blog.create({
    ...prepareBlogPost(input),
    slug,
    source: 'manual',
    createdBy: userId,
    updatedBy: userId,
  });
  revalidate([post.slug]);
  return post.toObject();
};

const update = async (id: string, input: Partial<BlogInput>, userId: string) => {
  const post = await Blog.findById(id);
  if (!post) throw AppError.notFound('Post');
  if (input.slug !== undefined) {
    assertUsableSlug(input.slug);
    if (await Blog.exists({ slug: input.slug, _id: { $ne: post._id } })) {
      throw AppError.conflict(`Another post already uses /blog/${input.slug}`);
    }
  }
  const previousSlug = post.slug;
  post.set({
    ...prepareBlogPost(input, post),
    updatedBy: userId,
    ...(post.source === 'aiblogwrite' ? { locallyEdited: true } : {}),
  });
  await post.save();
  revalidate([previousSlug, post.slug]);
  return post.toObject();
};

const remove = async (id: string) => {
  const post = await Blog.findByIdAndDelete(id);
  if (!post) throw AppError.notFound('Post');
  if (post.source === 'aiblogwrite' && post.externalSlug) {
    await BlogAiDismissed.updateOne(
      { externalSlug: post.externalSlug },
      { $set: { externalSlug: post.externalSlug } },
      { upsert: true },
    );
  }
  revalidate([post.slug]);
};

export const blogService = {
  listPublic,
  getPublicBySlug,
  tags,
  listAdmin,
  adminMeta,
  getById,
  create,
  update,
  remove,
  uniqueSlug,
};
