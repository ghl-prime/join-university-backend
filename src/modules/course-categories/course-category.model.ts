import { type InferSchemaType, Schema, model } from 'mongoose';

import { seoSchema } from '@/core/db/shared-schemas.js';

const courseCategorySchema = new Schema(
  {
    name: { type: String, required: true, unique: true, trim: true },
    slug: { type: String, required: true, unique: true, trim: true, lowercase: true },
    description: { type: String, trim: true },
    order: { type: Number, default: 0, index: true },
    showOnHome: { type: Boolean, default: false },
    homeOrder: { type: Number, default: null },
    isActive: { type: Boolean, default: true },
    seo: { type: seoSchema },
  },
  { timestamps: true, versionKey: false },
);

export type CourseCategoryRecord = InferSchemaType<typeof courseCategorySchema>;
export const CourseCategory = model('CourseCategory', courseCategorySchema);
