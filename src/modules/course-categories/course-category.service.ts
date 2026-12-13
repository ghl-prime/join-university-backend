import { AppError } from '@/core/http/app-error.js';
import { revalidateFrontend } from '@/services/revalidate.js';
import { Course } from '@/modules/courses/course.model.js';

import { CourseCategory } from './course-category.model.js';
import type { CourseCategoryInput } from './course-category.schema.js';

const revalidate = () => {
  revalidateFrontend({ paths: ['/', '/courses'], tags: ['courses', 'course-categories'] });
};

/** Active categories in display order, with the number of published courses in each. */
const listPublic = async () => {
  const [categories, counts] = await Promise.all([
    CourseCategory.find({ isActive: true }).sort({ order: 1, name: 1 }).lean(),
    Course.aggregate<{ _id: string; count: number }>([
      { $match: { isPublished: true } },
      { $group: { _id: '$category', count: { $sum: 1 } } },
    ]),
  ]);
  const countByName = new Map(counts.map((c) => [c._id, c.count]));
  return categories.map((category) => ({ ...category, courseCount: countByName.get(category.name) ?? 0 }));
};

const listAdmin = () => CourseCategory.find().sort({ order: 1, name: 1 }).lean();

const create = async (input: CourseCategoryInput) => {
  const category = await CourseCategory.create(input);
  revalidate();
  return category.toObject();
};

/** Renaming a category renames it on every course that uses it. */
const update = async (id: string, input: Partial<CourseCategoryInput>) => {
  const category = await CourseCategory.findById(id);
  if (!category) throw AppError.notFound('Course category');
  const previousName = category.name;
  category.set(input);
  await category.save();
  if (input.name && input.name !== previousName) {
    await Course.updateMany({ category: previousName }, { $set: { category: input.name } });
  }
  revalidate();
  return category.toObject();
};

const remove = async (id: string) => {
  const category = await CourseCategory.findById(id);
  if (!category) throw AppError.notFound('Course category');
  const inUse = await Course.countDocuments({ category: category.name });
  if (inUse > 0) throw AppError.conflict(`${inUse} course(s) still use "${category.name}". Move them first.`);
  await category.deleteOne();
  revalidate();
};

export const courseCategoryService = { listPublic, listAdmin, create, update, remove };
