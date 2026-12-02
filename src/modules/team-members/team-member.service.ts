import { AppError } from '@/core/http/app-error.js';
import { revalidateFrontend } from '@/services/revalidate.js';

import { TeamMember } from './team-member.model.js';
import type { TeamMemberInput } from './team-member.schema.js';

const revalidate = () => {
  revalidateFrontend({ paths: ['/about-us'], tags: ['team-members'] });
};

const listPublic = () =>
  TeamMember.find({ isPublished: true }).select('-isPublished -createdAt').sort({ order: 1, _id: 1 }).lean();

const listAdmin = () => TeamMember.find().sort({ order: 1, _id: 1 }).lean();

const nextOrder = async () => {
  const last = await TeamMember.findOne().sort({ order: -1 }).select('order').lean();
  return (last?.order ?? 0) + 1;
};

const create = async (input: TeamMemberInput) => {
  if (await TeamMember.exists({ slug: input.slug }))
    throw AppError.conflict(`Another team member already uses the key "${input.slug}"`);
  const row = await TeamMember.create({ ...input, order: input.order ?? (await nextOrder()) });
  revalidate();
  return row.toObject();
};

const update = async (id: string, input: Partial<TeamMemberInput>) => {
  if (input.slug && (await TeamMember.exists({ slug: input.slug, _id: { $ne: id } }))) {
    throw AppError.conflict(`Another team member already uses the key "${input.slug}"`);
  }
  const row = await TeamMember.findByIdAndUpdate(
    id,
    { $set: input },
    { new: true, runValidators: true },
  ).lean();
  if (!row) throw AppError.notFound('Team member');
  revalidate();
  return row;
};

/** Sets `order` to the position in `ids`. */
const reorder = async (ids: string[]) => {
  await TeamMember.bulkWrite(
    ids.map((id, index) => ({ updateOne: { filter: { _id: id }, update: { $set: { order: index + 1 } } } })),
  );
  revalidate();
  return { reordered: ids.length };
};

const remove = async (id: string) => {
  const row = await TeamMember.findByIdAndDelete(id);
  if (!row) throw AppError.notFound('Team member');
  revalidate();
};

export const teamMemberService = { listPublic, listAdmin, create, update, reorder, remove };
