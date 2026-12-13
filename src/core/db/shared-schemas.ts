import { Schema } from 'mongoose';

/** Mongoose sub-documents shared by several collections (mirror the zod shapes in core/validation/common.ts). */

export const imageAssetSchema = new Schema(
  {
    src: { type: String, required: true, trim: true },
    alt: { type: String, trim: true, default: '' },
  },
  { _id: false },
);

export const navItemSchema = new Schema(
  {
    label: { type: String, required: true, trim: true },
    href: { type: String, required: true, trim: true },
    external: { type: Boolean },
  },
  { _id: false },
);

export const seoSchema = new Schema(
  {
    metaTitle: { type: String, trim: true },
    metaDescription: { type: String, trim: true },
    canonicalUrl: { type: String, trim: true },
    ogImageUrl: { type: String, trim: true },
    robotsIndex: { type: Boolean, default: true },
  },
  { _id: false },
);
