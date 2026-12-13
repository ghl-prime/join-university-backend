import { type InferSchemaType, Schema, model } from 'mongoose';

import { PAGE_STATUSES } from './page.schema.js';

const pageSchema = new Schema(
  {
    slug: { type: String, required: true, unique: true, trim: true, lowercase: true },
    title: { type: String, required: true, trim: true },
    path: { type: String, trim: true },
    sections: { type: Schema.Types.Mixed, default: {} },
    status: { type: String, enum: PAGE_STATUSES, default: 'published' },
    updatedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true, versionKey: false, minimize: false },
);

export type PageRecord = InferSchemaType<typeof pageSchema>;
export const Page = model('Page', pageSchema);
