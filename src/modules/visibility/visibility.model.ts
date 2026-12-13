import { Schema, Types, model } from 'mongoose';

import { ALL_PROVIDERS, RUN_STATUSES } from './visibility.constants.js';

/**
 * Collections of the visibility tracker (all new; nothing existing is touched):
 * visibilityquestions, visibilityresults, visibilityruns, visibilitylocks, visibilityusages, visibilitysettings.
 */

const questionSchema = new Schema(
  {
    question: { type: String, required: true, trim: true, maxlength: 300 },
    /** Lower-cased question text, the uniqueness key. */
    key: { type: String, required: true, unique: true },
    keyword: { type: String, required: true, trim: true, maxlength: 120 },
    topic: { type: String, trim: true, default: 'general', maxlength: 80 },
    isActive: { type: Boolean, default: true, index: true },
    order: { type: Number, default: 0 },
  },
  { timestamps: true, versionKey: false },
);
questionSchema.index({ order: 1, createdAt: 1 });

const competitorSchema = new Schema(
  { name: { type: String, required: true, maxlength: 120 }, domain: { type: String, default: null } },
  { _id: false },
);

const resultSchema = new Schema(
  {
    questionId: { type: Types.ObjectId, ref: 'VisibilityQuestion', required: true },
    provider: { type: String, enum: ALL_PROVIDERS, required: true },
    checkedAt: { type: Date, required: true },
    source: { type: String, enum: ['automatic', 'manual'], required: true },
    runId: { type: Types.ObjectId, default: null },
    mentioned: { type: Boolean, required: true },
    position: { type: Number, default: null },
    matchedBy: { type: [String], default: [] },
    citations: { type: [String], default: [] },
    competitors: { type: [competitorSchema], default: [] },
    snippet: { type: String, default: '', maxlength: 1000 },
    metrics: { type: Schema.Types.Mixed, default: null },
    error: { type: new Schema({ code: String, message: String }, { _id: false }), default: null },
    enteredBy: { type: Types.ObjectId, default: null },
  },
  { versionKey: false },
);
resultSchema.index({ questionId: 1, provider: 1, checkedAt: 1 }, { unique: true });
resultSchema.index({ checkedAt: -1 });
resultSchema.index({ provider: 1, checkedAt: -1 });
// A resumed run can never store the same question/provider twice.
resultSchema.index(
  { runId: 1, questionId: 1, provider: 1 },
  { unique: true, partialFilterExpression: { runId: { $type: 'objectId' } } },
);

const taskSchema = new Schema(
  { questionId: { type: Types.ObjectId, required: true }, provider: { type: String, required: true } },
  { _id: false },
);

const runSchema = new Schema(
  {
    status: { type: String, enum: RUN_STATUSES, required: true, index: true },
    trigger: { type: String, enum: ['manual', 'schedule'], required: true },
    startedBy: { type: Types.ObjectId, default: null },
    providers: { type: [String], default: [] },
    skippedProviders: {
      type: [new Schema({ provider: String, reason: String }, { _id: false })],
      default: [],
    },
    total: { type: Number, default: 0 },
    completed: { type: Number, default: 0 },
    failed: { type: Number, default: 0 },
    skipped: { type: Number, default: 0 },
    currentTask: {
      type: new Schema({ questionId: Types.ObjectId, provider: String, question: String }, { _id: false }),
      default: null,
    },
    pending: { type: [taskSchema], default: [] },
    errors: {
      type: [
        new Schema(
          { provider: { type: String, default: null }, code: String, message: String, at: Date },
          { _id: false },
        ),
      ],
      default: [],
    },
    pauseRequested: { type: Boolean, default: false },
    cancelRequested: { type: Boolean, default: false },
    pauseReason: { type: String, enum: ['user', 'quota', null], default: null },
    resumeAfter: { type: Date, default: null },
    startedAt: { type: Date, default: null },
    finishedAt: { type: Date, default: null },
    heartbeatAt: { type: Date, default: null },
    lockExpiresAt: { type: Date, default: null },
  },
  { timestamps: { createdAt: true, updatedAt: false }, versionKey: false },
);
runSchema.index({ createdAt: -1 });

/** Single document (`_id: "visibility-run"`): who may run right now. */
const lockSchema = new Schema(
  {
    _id: { type: String },
    ownerId: { type: String, required: true },
    expiresAt: { type: Date, required: true },
  },
  { versionKey: false },
);

const usageSchema = new Schema(
  {
    provider: { type: String, required: true },
    period: { type: String, enum: ['daily', 'monthly'], required: true },
    windowStart: { type: Date, required: true },
    count: { type: Number, default: 0 },
  },
  { versionKey: false },
);
usageSchema.index({ provider: 1, period: 1, windowStart: 1 }, { unique: true });

const settingsSchema = new Schema(
  {
    _id: { type: String },
    schedule: {
      type: new Schema(
        {
          enabled: Boolean,
          dayOfWeek: { type: Number, min: 0, max: 6 },
          hour: { type: Number, min: 0, max: 23 },
          timezone: String,
        },
        { _id: false },
      ),
    },
    lastScheduledSlot: { type: Date },
  },
  { versionKey: false },
);

export const VisibilityQuestion = model('VisibilityQuestion', questionSchema);
export const VisibilityResult = model('VisibilityResult', resultSchema);
export const VisibilityRun = model('VisibilityRun', runSchema);
export const VisibilityLock = model('VisibilityLock', lockSchema);
export const VisibilityUsage = model('VisibilityUsage', usageSchema);
export const VisibilitySettings = model('VisibilitySettings', settingsSchema);
