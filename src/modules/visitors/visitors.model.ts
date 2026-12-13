import { type InferSchemaType, Schema, model } from 'mongoose';

import { env } from '@/config/env.js';

const ttlSeconds = env.VISITOR_RETENTION_DAYS * 86_400;

/** One page opened during a visit. */
const pageViewSchema = new Schema(
  {
    path: { type: String, required: true, maxlength: 500 },
    title: { type: String, maxlength: 200 },
    at: { type: Date, required: true },
  },
  { _id: false },
);

/**
 * One visit to the public website: a browser tab session that ends after 30 minutes without activity. Written by
 * POST /api/v1/track (VisitorTracker on the website). Signed-in dashboard users are not recorded. Old visits are
 * deleted automatically after VISITOR_RETENTION_DAYS (TTL index; applied when the index is first created).
 */
const visitSchema = new Schema(
  {
    /** Random id for the tab session (sessionStorage). One document per session. */
    sid: { type: String, required: true, maxlength: 64 },
    /** Random id for the browser (first-party cookie "llc_vid"), shared by its visits. */
    vid: { type: String, required: true, maxlength: 64 },

    startedAt: { type: Date, required: true },
    lastSeenAt: { type: Date, required: true },

    ip: { type: String, default: '', maxlength: 64 },
    country: { type: String, default: '', maxlength: 2 },
    region: { type: String, default: '', maxlength: 100 },
    city: { type: String, default: '', maxlength: 100 },

    channel: { type: String, required: true, maxlength: 20 },
    source: { type: String, required: true, maxlength: 120 },
    referrer: { type: String, default: '', maxlength: 1000 },
    utm: {
      source: { type: String, maxlength: 200 },
      medium: { type: String, maxlength: 200 },
      campaign: { type: String, maxlength: 200 },
      term: { type: String, maxlength: 200 },
      content: { type: String, maxlength: 200 },
    },

    landingPage: { type: String, required: true, maxlength: 500 },
    pages: { type: [pageViewSchema], default: [] },
    pageViews: { type: Number, default: 0, min: 0 },

    userAgent: { type: String, default: '', maxlength: 500 },
    device: { type: String, default: 'desktop', maxlength: 20 },
    browser: { type: String, default: '', maxlength: 40 },
    os: { type: String, default: '', maxlength: 40 },
    screen: { type: String, default: '', maxlength: 20 },
    language: { type: String, default: '', maxlength: 35 },

    /** The user agent announced automation (crawler, script, headless browser, webdriver). */
    bot: { type: Boolean, default: false },
    /** First scroll / pointer / key / touch. A visit with this set is a person. */
    interactedAt: { type: Date },

    /** A form (consultation, contact, application) was sent during or after this visit. */
    lead: { type: Boolean, default: false },
    /** The submission that made it a lead, and which inbox it is in. */
    leadId: { type: Schema.Types.ObjectId },
    leadKind: { type: String, maxlength: 20 },
  },
  { collection: 'visits', versionKey: false },
);

visitSchema.index({ sid: 1 }, { unique: true });
visitSchema.index({ vid: 1, startedAt: -1 });
visitSchema.index({ startedAt: 1 }, { expireAfterSeconds: ttlSeconds, name: 'visit_ttl' });

export type VisitDoc = InferSchemaType<typeof visitSchema>;
export const Visit = model('Visit', visitSchema);

/**
 * One request from a crawler (AI, search engine, SEO tool, link preview). Crawlers do not run JavaScript, so these are
 * logged by the website's proxy on the server, not by the visitor tracker.
 */
const crawlerHitSchema = new Schema(
  {
    at: { type: Date, required: true },
    name: { type: String, required: true, maxlength: 80 },
    category: { type: String, required: true, maxlength: 10 },
    path: { type: String, required: true, maxlength: 500 },
    ip: { type: String, default: '', maxlength: 64 },
    country: { type: String, default: '', maxlength: 2 },
    userAgent: { type: String, default: '', maxlength: 500 },
  },
  { collection: 'crawlerhits', versionKey: false },
);

crawlerHitSchema.index({ category: 1, at: -1 });
crawlerHitSchema.index({ at: 1 }, { expireAfterSeconds: ttlSeconds, name: 'crawler_ttl' });

export const CrawlerHit = model('CrawlerHit', crawlerHitSchema);
