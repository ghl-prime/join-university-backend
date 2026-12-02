import { type InferSchemaType, Schema, model } from 'mongoose';

import { imageAssetSchema, seoSchema } from '@/core/db/shared-schemas.js';

import { BLOG_SOURCES, BLOG_STATUSES } from './blog.schema.js';

/** Model name kept as `Blog` (collection `blogs`), as in the source backend. */
const blogSchema = new Schema(
  {
    title: { type: String, required: true, trim: true },
    slug: { type: String, required: true, unique: true, trim: true, lowercase: true },
    excerpt: { type: String, default: '' },
    content: { type: String, default: '' },
    coverImage: { type: imageAssetSchema },
    author: { type: String, trim: true, default: 'Join University Team' },
    category: { type: String, trim: true, default: '' },
    tags: { type: [String], default: [], index: true },
    status: { type: String, enum: BLOG_STATUSES, default: 'draft', index: true },
    publishedAt: { type: Date, default: null },
    readingMinutes: { type: Number, default: 1 },
    seo: { type: seoSchema },
    faqJsonLd: { type: String },
    source: { type: String, enum: BLOG_SOURCES, default: 'manual', index: true },
    legacyUrl: { type: String, trim: true },
    externalSlug: { type: String, index: true },
    externalUpdated: { type: String },
    /** Edited here, so later AIBlogWrite versions are not applied. */
    locallyEdited: { type: Boolean, default: false },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User' },
    updatedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true, versionKey: false },
);

blogSchema.index({ status: 1, publishedAt: -1 });

export type BlogRecord = InferSchemaType<typeof blogSchema>;
export const Blog = model('Blog', blogSchema);

/** AIBlogWrite posts deleted here, so the next sync does not bring them back (source: BlogAiDismissed). */
export const BlogAiDismissed = model(
  'BlogAiDismissed',
  new Schema(
    { externalSlug: { type: String, required: true, unique: true } },
    { timestamps: true, versionKey: false },
  ),
);
