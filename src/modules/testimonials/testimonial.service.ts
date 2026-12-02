import { AppError } from '@/core/http/app-error.js';
import { revalidateFrontend } from '@/services/revalidate.js';

import { Testimonial } from './testimonial.model.js';
import type { TestimonialInput } from './testimonial.schema.js';

const revalidate = () => {
  revalidateFrontend({ paths: ['/'], tags: ['testimonials'] });
};

const listPublic = (limit: number) =>
  Testimonial.find({ isPublished: true })
    .select('-key -createdAt -isPublished')
    .sort({ order: 1, reviewedAt: -1, createdAt: -1 })
    .limit(limit)
    .lean();

const listAdmin = () => Testimonial.find().sort({ order: 1, createdAt: -1 }).lean();

const create = async (input: TestimonialInput) => {
  const row = await Testimonial.create({ initial: input.name.charAt(0).toUpperCase(), ...input });
  revalidate();
  return row.toObject();
};

const update = async (id: string, input: Partial<TestimonialInput>) => {
  const row = await Testimonial.findByIdAndUpdate(
    id,
    { $set: input },
    { new: true, runValidators: true },
  ).lean();
  if (!row) throw AppError.notFound('Testimonial');
  revalidate();
  return row;
};

const remove = async (id: string) => {
  const row = await Testimonial.findByIdAndDelete(id);
  if (!row) throw AppError.notFound('Testimonial');
  revalidate();
};

export const testimonialService = { listPublic, listAdmin, create, update, remove };
