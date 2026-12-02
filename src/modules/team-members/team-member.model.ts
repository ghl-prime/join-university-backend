import { type InferSchemaType, Schema, model } from 'mongoose';

import { imageAssetSchema } from '@/core/db/shared-schemas.js';

const teamMemberSchema = new Schema(
  {
    slug: { type: String, required: true, unique: true, trim: true, lowercase: true },
    name: { type: String, required: true, trim: true },
    role: { type: String, required: true, trim: true },
    company: { type: String, trim: true },
    photo: { type: imageAssetSchema, required: true },
    summary: { type: String, trim: true },
    /** Bio blocks are validated by zod (`bioBlock`) and stored as JSON. */
    bio: { type: [Schema.Types.Mixed], default: [] },
    order: { type: Number, default: 0, index: true },
    isPublished: { type: Boolean, default: true, index: true },
  },
  { timestamps: true, versionKey: false },
);

export type TeamMemberRecord = InferSchemaType<typeof teamMemberSchema>;
export const TeamMember = model('TeamMember', teamMemberSchema);
