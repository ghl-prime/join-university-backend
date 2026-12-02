import { type InferSchemaType, Schema, model } from 'mongoose';

import { imageAssetSchema, seoSchema } from '@/core/db/shared-schemas.js';

/**
 * Join University courses (replaces the source's NCUK course/university/country model). Tab blocks are stored as validated
 * JSON (zod `courseTab`), since they are rendered verbatim by the frontend.
 */
const courseSchema = new Schema(
  {
    slug: { type: String, required: true, unique: true, trim: true, lowercase: true },
    title: { type: String, required: true, trim: true },
    directoryTitle: { type: String, trim: true },
    category: { type: String, required: true, trim: true, index: true },
    programmeTypes: { type: [String], default: [], index: true },
    level: { type: String, trim: true, index: true },
    facts: { type: [new Schema({ label: String, value: String }, { _id: false })], default: [] },
    fees: { type: [new Schema({ label: String, value: String }, { _id: false })], default: [] },
    image: { type: imageAssetSchema },
    heroImage: { type: imageAssetSchema },
    description: { type: String, trim: true },
    duration: { type: String, trim: true },
    highlights: { type: [String], default: [] },
    curriculum: {
      type: [new Schema({ title: { type: String, required: true }, description: String }, { _id: false })],
      default: [],
    },
    tabs: {
      type: [
        new Schema(
          { label: { type: String, required: true }, sections: { type: Schema.Types.Mixed, default: [] } },
          { _id: false },
        ),
      ],
      default: [],
    },
    directoryOrder: { type: Number, default: null, index: true },
    featuredOrder: { type: Number, default: null, index: true },
    liveUrl: { type: String, trim: true },
    isPublished: { type: Boolean, default: true, index: true },
    seo: { type: seoSchema },
    updatedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true, versionKey: false },
);

courseSchema.index({ title: 'text', directoryTitle: 'text', description: 'text' });

export type CourseRecord = InferSchemaType<typeof courseSchema>;
export const Course = model('Course', courseSchema);
