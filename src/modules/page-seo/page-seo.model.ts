import { type InferSchemaType, Schema, model } from 'mongoose';

import { CHANGE_FREQUENCIES, TWITTER_CARDS } from './page-seo.schema.js';

/** Collection `pageseos`, one row per (pageSlug, locale) — same keys as the source backend. */
const pageSeoSchema = new Schema(
  {
    pageSlug: { type: String, required: true, trim: true },
    locale: { type: String, default: 'en', trim: true },
    pageTitle: { type: String, trim: true },
    metaTitle: { type: String, required: true, trim: true },
    metaDescription: { type: String, trim: true },
    metaKeywords: { type: String, trim: true },
    canonicalUrl: { type: String, trim: true },
    robotsIndex: { type: Boolean, default: true },
    robotsFollow: { type: Boolean, default: true },
    ogTitle: { type: String, trim: true },
    ogDescription: { type: String, trim: true },
    ogImageUrl: { type: String, trim: true },
    ogImageAlt: { type: String, trim: true },
    ogType: { type: String, default: 'website' },
    twitterCard: { type: String, enum: TWITTER_CARDS, default: 'summary_large_image' },
    twitterTitle: { type: String, trim: true },
    twitterDescription: { type: String, trim: true },
    twitterImageUrl: { type: String, trim: true },
    jsonLd: { type: [Schema.Types.Mixed], default: [] },
    hreflang: { type: [new Schema({ locale: String, href: String }, { _id: false })], default: [] },
    sitemapEnabled: { type: Boolean, default: true },
    sitemapPriority: { type: Number, default: 0.5, min: 0, max: 1 },
    sitemapChangeFrequency: { type: String, enum: CHANGE_FREQUENCIES, default: 'monthly' },
    isActive: { type: Boolean, default: true },
    updatedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true, versionKey: false },
);

pageSeoSchema.index({ pageSlug: 1, locale: 1 }, { unique: true });
pageSeoSchema.index({ sitemapEnabled: 1, isActive: 1 });

export type PageSeoRecord = InferSchemaType<typeof pageSeoSchema>;
export const PageSeo = model('PageSeo', pageSeoSchema);
