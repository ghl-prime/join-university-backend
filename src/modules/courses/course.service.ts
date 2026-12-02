import type { FilterQuery } from 'mongoose';

import { AppError } from '@/core/http/app-error.js';
import { containsRegex, pageMeta } from '@/core/utils/text.js';
import { revalidateFrontend } from '@/services/revalidate.js';
import { CourseCategory } from '@/modules/course-categories/course-category.model.js';
import { ProgrammeType } from '@/modules/programme-types/programme-type.model.js';

import { Course, type CourseRecord } from './course.model.js';
import type { CourseInput } from './course.schema.js';

/** Fields for cards and the directory (no tab bodies). */
const CARD_FIELDS =
  'slug title directoryTitle category level programmeTypes image description duration fees directoryOrder featuredOrder highlights updatedAt';

interface ListQuery {
  page: number;
  limit: number;
  search?: string;
  category?: string;
  programmeType?: string;
}

const searchFilter = (search?: string): FilterQuery<CourseRecord> =>
  search
    ? {
        $or: [
          { title: containsRegex(search) },
          { directoryTitle: containsRegex(search) },
          { category: containsRegex(search) },
        ],
      }
    : {};

const assertCategory = async (name: string | undefined) => {
  if (name === undefined) return;
  if (!(await CourseCategory.exists({ name }))) {
    throw AppError.badRequest(`Unknown course category "${name}". Create it under course categories first.`);
  }
};

const assertProgrammeTypes = async (slugs: string[] | undefined) => {
  if (!slugs?.length) return;
  const found = await ProgrammeType.find({ slug: { $in: slugs } })
    .select('slug')
    .lean();
  const known = new Set(found.map((t) => t.slug));
  const unknown = slugs.filter((s) => !known.has(s));
  if (unknown.length) {
    throw AppError.badRequest(
      `Unknown programme type(s): ${unknown.join(', ')}. Create them under programme types first.`,
    );
  }
};

const filtersOf = (query: ListQuery): FilterQuery<CourseRecord> => ({
  ...searchFilter(query.search),
  ...(query.category ? { category: query.category } : {}),
  ...(query.programmeType ? { programmeTypes: query.programmeType } : {}),
});

const revalidate = (slugs: string[]) => {
  revalidateFrontend({ paths: ['/', '/courses', ...slugs.map((s) => `/course/${s}`)], tags: ['courses'] });
};

// ------------------------------------------------------------------------------------------- public

const listPublic = async (query: ListQuery & { featured?: boolean; directory?: boolean }) => {
  const filter: FilterQuery<CourseRecord> = {
    isPublished: true,
    ...filtersOf(query),
    ...(query.featured ? { featuredOrder: { $ne: null } } : {}),
    ...(query.directory ? { directoryOrder: { $ne: null } } : {}),
  };
  const sort: Record<string, 1 | -1> = query.featured
    ? { featuredOrder: 1, _id: 1 }
    : { directoryOrder: 1, title: 1, _id: 1 };
  const [data, total] = await Promise.all([
    Course.find(filter)
      .select(CARD_FIELDS)
      .sort(sort)
      .skip((query.page - 1) * query.limit)
      .limit(query.limit)
      .lean(),
    Course.countDocuments(filter),
  ]);
  return { data, meta: pageMeta(query.page, query.limit, total) };
};

const getPublicBySlug = async (slug: string) => {
  const course = await Course.findOne({ slug, isPublished: true }).select('-updatedBy').lean();
  if (!course) throw AppError.notFound('Course');
  return course;
};

/** Same rule as the frontend's getRelatedCourses: same category (with images first), then featured. */
const related = async (slug: string, limit: number) => {
  const course = await Course.findOne({ slug, isPublished: true }).select('category').lean();
  if (!course) throw AppError.notFound('Course');
  const [sameCategory, featured] = await Promise.all([
    Course.find({ isPublished: true, category: course.category, slug: { $ne: slug } })
      .select(CARD_FIELDS)
      .sort({ directoryOrder: 1, title: 1 })
      .lean(),
    Course.find({ isPublished: true, featuredOrder: { $ne: null }, slug: { $ne: slug } })
      .select(CARD_FIELDS)
      .sort({ featuredOrder: 1 })
      .lean(),
  ]);
  const ordered = [...sameCategory.filter((c) => c.image), ...featured, ...sameCategory];
  const seen = new Set<string>();
  return ordered
    .filter((c) => {
      if (seen.has(c.slug)) return false;
      seen.add(c.slug);
      return true;
    })
    .slice(0, limit);
};

// -------------------------------------------------------------------------------------------- admin

const ADMIN_SORTS: Record<string, Record<string, 1 | -1>> = {
  order: { directoryOrder: 1, title: 1, _id: 1 },
  title: { title: 1, _id: 1 },
  '-title': { title: -1, _id: 1 },
  updated: { updatedAt: 1, _id: 1 },
  '-updated': { updatedAt: -1, _id: 1 },
};

const listAdmin = async (
  query: ListQuery & {
    isPublished?: boolean;
    level?: string;
    featured?: boolean;
    sort: string;
  },
) => {
  const filter: FilterQuery<CourseRecord> = {
    ...filtersOf(query),
    ...(query.level ? { level: query.level } : {}),
    ...(query.featured === undefined ? {} : { featuredOrder: query.featured ? { $ne: null } : null }),
    ...(query.isPublished !== undefined ? { isPublished: query.isPublished } : {}),
  };
  const [data, total] = await Promise.all([
    Course.find(filter)
      .select(`${CARD_FIELDS} isPublished liveUrl createdAt`)
      .sort(ADMIN_SORTS[query.sort] ?? ADMIN_SORTS.order)
      .skip((query.page - 1) * query.limit)
      .limit(query.limit)
      .lean(),
    Course.countDocuments(filter),
  ]);
  return { data, meta: pageMeta(query.page, query.limit, total) };
};

/** Filter options for the admin list: distinct levels and publish totals. */
const adminMeta = async () => {
  const [levels, published, total] = await Promise.all([
    Course.aggregate<{ _id: string; count: number }>([
      { $match: { level: { $nin: [null, ''] } } },
      { $group: { _id: '$level', count: { $sum: 1 } } },
      { $sort: { _id: 1 } },
    ]),
    Course.countDocuments({ isPublished: true }),
    Course.estimatedDocumentCount(),
  ]);
  return {
    levels: levels.map((l) => ({ level: l._id, count: l.count })),
    totals: { total, published, draft: total - published },
  };
};

const getById = async (id: string) => {
  const course = await Course.findById(id).lean();
  if (!course) throw AppError.notFound('Course');
  return course;
};

const create = async (input: CourseInput, userId: string) => {
  await assertCategory(input.category);
  await assertProgrammeTypes(input.programmeTypes);
  if (await Course.exists({ slug: input.slug }))
    throw AppError.conflict(`Another course already uses /course/${input.slug}`);
  const course = await Course.create({ ...input, updatedBy: userId });
  revalidate([course.slug]);
  return course.toObject();
};

const update = async (id: string, input: Partial<CourseInput>, userId: string) => {
  const course = await Course.findById(id);
  if (!course) throw AppError.notFound('Course');
  await assertCategory(input.category);
  await assertProgrammeTypes(input.programmeTypes);
  if (input.slug && input.slug !== course.slug && (await Course.exists({ slug: input.slug }))) {
    throw AppError.conflict(`Another course already uses /course/${input.slug}`);
  }
  const previousSlug = course.slug;
  course.set({ ...input, updatedBy: userId });
  await course.save();
  revalidate([previousSlug, course.slug]);
  return course.toObject();
};

const remove = async (id: string) => {
  const course = await Course.findByIdAndDelete(id);
  if (!course) throw AppError.notFound('Course');
  revalidate([course.slug]);
};

export const courseService = {
  listPublic,
  getPublicBySlug,
  related,
  listAdmin,
  adminMeta,
  getById,
  create,
  update,
  remove,
};
