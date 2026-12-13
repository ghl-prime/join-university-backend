import { type InferSchemaType, Schema, model } from 'mongoose';

import { imageAssetSchema, seoSchema } from '@/core/db/shared-schemas.js';

const courseCategorySchema = new Schema(
  {
    name: { type: String, required: true, unique: true, trim: true },
    slug: { type: String, required: true, unique: true, trim: true, lowercase: true },
    description: { type: String, trim: true },
    /** Short card text on the website (Home subject cards, menus). */
    summary: { type: String, trim: true },
    /** Card / menu image (a site path such as /images/... or an uploaded file). */
    image: { type: imageAssetSchema },
    /** lucide icon name shown on the subject card, e.g. "Briefcase". */
    icon: { type: String, trim: true },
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
