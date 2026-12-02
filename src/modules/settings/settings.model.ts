import { type InferSchemaType, Schema, model } from 'mongoose';

import { imageAssetSchema } from '@/core/db/shared-schemas.js';

const phoneSchema = new Schema({ display: String, href: String }, { _id: false });

/** Singleton-style settings documents keyed by `key` (only `site` today). */
const siteSettingsSchema = new Schema(
  {
    key: { type: String, required: true, unique: true, default: 'site' },
    name: { type: String, required: true, trim: true },
    shortName: String,
    title: String,
    description: String,
    url: String,
    locale: String,
    founded: Number,
    phone: { type: phoneSchema },
    phones: { type: [phoneSchema], default: [] },
    email: String,
    address: String,
    addressMapUrl: String,
    whatsapp: { type: new Schema({ display: String, number: String, href: String }, { _id: false }) },
    companyRegistration: { type: new Schema({ label: String, number: String }, { _id: false }) },
    developer: { type: new Schema({ label: String, href: String }, { _id: false }) },
    socials: { type: Map, of: String, default: {} },
    videoChannel: String,
    googleReviews: {
      type: new Schema(
        {
          rating: String,
          count: String,
          url: String,
          name: String,
          avatar: { type: imageAssetSchema },
          writeReviewLabel: String,
        },
        { _id: false },
      ),
    },
    businessHours: { type: [String], default: [] },
    defaultOgImage: { type: imageAssetSchema },
    themeColor: String,
    updatedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true, versionKey: false },
);

export type SiteSettingsRecord = InferSchemaType<typeof siteSettingsSchema>;
export const SiteSettings = model('SiteSettings', siteSettingsSchema);
