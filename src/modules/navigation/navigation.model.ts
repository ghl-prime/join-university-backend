import { type InferSchemaType, Schema, model } from 'mongoose';

import { navItemSchema } from '@/core/db/shared-schemas.js';

const navigationSchema = new Schema(
  {
    key: { type: String, required: true, unique: true, trim: true, lowercase: true },
    label: { type: String, trim: true, default: '' },
    items: { type: [navItemSchema], default: [] },
    columns: {
      type: [
        new Schema(
          { title: { type: String, required: true }, items: { type: [navItemSchema], default: [] } },
          { _id: false },
        ),
      ],
      default: [],
    },
    ctas: {
      type: [new Schema({ key: String, label: String, href: String }, { _id: false })],
      default: [],
    },
    extras: { type: Schema.Types.Mixed, default: {} },
    updatedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true, versionKey: false, minimize: false },
);

export type NavigationRecord = InferSchemaType<typeof navigationSchema>;
export const Navigation = model('Navigation', navigationSchema);
