import { type InferSchemaType, Schema, model } from 'mongoose';

import { env } from '@/config/env.js';

import { CHANNELS } from './analytics.classify.js';

/**
 * Cookieless visitor analytics (all new collections): analyticsevents, analyticscrawlerhits, analyticssalts.
 * No IP address, full user agent or cookie is stored. Events expire after ANALYTICS_RETENTION_DAYS (TTL index; the
 * value is applied when the index is first created — change it on an existing database with `collMod`).
 */
const ttlSeconds = env.ANALYTICS_RETENTION_DAYS * 86_400;

const eventSchema = new Schema(
  {
    type: { type: String, enum: ['pageview', 'engagement'], required: true },
    ts: { type: Date, required: true },
    /** sha256(daily salt + IP + UA), truncated; changes every day. */
    visitorId: { type: String, required: true },
    sessionId: { type: String, required: true },
    /** First pageview of its session (source, entry page and bounce figures use these). */
    isEntry: { type: Boolean, default: false },
    path: { type: String, required: true },
    title: { type: String, default: null },
    referrer: { type: String, default: null },
    referrerHost: { type: String, default: null },
    channel: { type: String, enum: CHANNELS, required: true },
    sourceName: { type: String, default: null },
    utmSource: { type: String, default: null },
    utmMedium: { type: String, default: null },
    utmCampaign: { type: String, default: null },
    device: { type: String, enum: ['desktop', 'mobile', 'tablet'], required: true },
    browser: { type: String, required: true },
    os: { type: String, required: true },
    country: { type: String, default: null },
    /** Engagement events only: visible time on the page in milliseconds. */
    durationMs: { type: Number, default: null },
  },
  { versionKey: false },
);
eventSchema.index({ ts: 1 }, { expireAfterSeconds: ttlSeconds });
eventSchema.index({ type: 1, ts: 1 });
eventSchema.index({ path: 1, ts: 1 });
/** Page-wise unique visitors: distinct visitors per page within a time range. */
eventSchema.index({ type: 1, path: 1, visitorId: 1, ts: 1 });
eventSchema.index({ channel: 1, ts: 1 });
eventSchema.index({ visitorId: 1, ts: -1 });

const crawlerHitSchema = new Schema(
  {
    ts: { type: Date, required: true },
    bot: { type: String, required: true },
    category: { type: String, required: true },
    ai: { type: Boolean, default: false },
    path: { type: String, required: true },
  },
  { versionKey: false },
);
crawlerHitSchema.index({ ts: 1 }, { expireAfterSeconds: ttlSeconds });
crawlerHitSchema.index({ bot: 1, ts: 1 });

const saltSchema = new Schema(
  {
    day: { type: String, required: true, unique: true },
    salt: { type: String, required: true },
  },
  { versionKey: false },
);

export type AnalyticsEventRecord = InferSchemaType<typeof eventSchema>;
export const AnalyticsEvent = model('AnalyticsEvent', eventSchema);
export const AnalyticsCrawlerHit = model('AnalyticsCrawlerHit', crawlerHitSchema);
export const AnalyticsSalt = model('AnalyticsSalt', saltSchema);
