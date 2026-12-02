import { AppError } from '@/core/http/app-error.js';
import { revalidateFrontend } from '@/services/revalidate.js';
import { Course } from '@/modules/courses/course.model.js';

import { ProgrammeType } from './programme-type.model.js';
import type { ProgrammeTypeInput } from './programme-type.schema.js';

const revalidate = () => {
  revalidateFrontend({ paths: ['/', '/courses'], tags: ['courses', 'programme-types'] });
};

/** Active programme types in display order, with the number of published courses of each type. */
const listPublic = async () => {
  const [types, counts] = await Promise.all([
    ProgrammeType.find({ isActive: true }).sort({ order: 1, name: 1 }).lean(),
    Course.aggregate<{ _id: string; count: number }>([
      { $match: { isPublished: true } },
      { $unwind: '$programmeTypes' },
      { $group: { _id: '$programmeTypes', count: { $sum: 1 } } },
    ]),
  ]);
  const countBySlug = new Map(counts.map((c) => [c._id, c.count]));
  return types.map((type) => ({ ...type, courseCount: countBySlug.get(type.slug) ?? 0 }));
};

const listAdmin = () => ProgrammeType.find().sort({ order: 1, name: 1 }).lean();

const create = async (input: ProgrammeTypeInput) => {
  const type = await ProgrammeType.create(input);
  revalidate();
  return type.toObject();
};

/** Changing a slug renames it on every course that references it. */
const update = async (id: string, input: Partial<ProgrammeTypeInput>) => {
  const type = await ProgrammeType.findById(id);
  if (!type) throw AppError.notFound('Programme type');
  const previousSlug = type.slug;
  type.set(input);
  await type.save();
  if (input.slug && input.slug !== previousSlug) {
    await Course.updateMany({ programmeTypes: previousSlug }, { $set: { 'programmeTypes.$': input.slug } });
  }
  revalidate();
  return type.toObject();
};

const remove = async (id: string) => {
  const type = await ProgrammeType.findById(id);
  if (!type) throw AppError.notFound('Programme type');
  const inUse = await Course.countDocuments({ programmeTypes: type.slug });
  if (inUse > 0) throw AppError.conflict(`${inUse} course(s) still use "${type.name}". Move them first.`);
  await type.deleteOne();
  revalidate();
};

export const programmeTypeService = { listPublic, listAdmin, create, update, remove };
