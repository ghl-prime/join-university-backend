import { type InferSchemaType, Schema, model } from 'mongoose';

const programmeTypeSchema = new Schema(
  {
    name: { type: String, required: true, unique: true, trim: true },
    slug: { type: String, required: true, unique: true, trim: true, lowercase: true },
    description: { type: String, trim: true },
    iconSrc: { type: String, trim: true },
    href: { type: String, trim: true, default: '/courses' },
    order: { type: Number, default: 0, index: true },
    showOnHome: { type: Boolean, default: false },
    isActive: { type: Boolean, default: true },
  },
  { timestamps: true, versionKey: false },
);

export type ProgrammeTypeRecord = InferSchemaType<typeof programmeTypeSchema>;
export const ProgrammeType = model('ProgrammeType', programmeTypeSchema);
