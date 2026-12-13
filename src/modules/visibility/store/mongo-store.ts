import { Types, type FilterQuery } from 'mongoose';

import { type QuotaCounts, quotaWindow } from '../quota.js';
import {
  VisibilityLock,
  VisibilityQuestion,
  VisibilityResult,
  VisibilityRun,
  VisibilitySettings,
  VisibilityUsage,
} from '../visibility.model.js';
import type { ProviderId } from '../visibility.constants.js';
import type { QuestionRecord, ResultRecord, RunRecord, SettingsRecord } from '../visibility.types.js';
import {
  DuplicateError,
  type NewResult,
  type NewRun,
  type QuestionFilter,
  type QuestionInput,
  type ResultFilter,
  type RunProgress,
  type VisibilityStore,
} from './store.js';

const LOCK_ID = 'visibility-run';
const SETTINGS_ID = 'settings';

const oid = (id: string): Types.ObjectId => new Types.ObjectId(id);
const isDuplicateKey = (error: unknown): boolean =>
  typeof error === 'object' && error !== null && (error as { code?: unknown }).code === 11000;
const escapeRegex = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

interface Raw {
  _id: unknown;
  [key: string]: unknown;
}

const toQuestion = (doc: Raw): QuestionRecord => ({
  id: String(doc._id),
  question: doc.question as string,
  keyword: doc.keyword as string,
  topic: doc.topic as string,
  isActive: doc.isActive as boolean,
  order: doc.order as number,
  createdAt: doc.createdAt as Date,
  updatedAt: doc.updatedAt as Date,
});

const toResult = (doc: Raw): ResultRecord => ({
  id: String(doc._id),
  questionId: String(doc.questionId),
  provider: doc.provider as ProviderId,
  checkedAt: doc.checkedAt as Date,
  source: doc.source as ResultRecord['source'],
  runId: doc.runId ? String(doc.runId) : null,
  mentioned: doc.mentioned as boolean,
  position: (doc.position as number | null | undefined) ?? null,
  matchedBy: (doc.matchedBy as ResultRecord['matchedBy'] | undefined) ?? [],
  citations: (doc.citations as string[] | undefined) ?? [],
  competitors: ((doc.competitors as ResultRecord['competitors'] | undefined) ?? []).map((c) => ({
    name: c.name,
    domain: c.domain ?? null,
  })),
  snippet: (doc.snippet as string | undefined) ?? '',
  metrics: (doc.metrics as ResultRecord['metrics'] | undefined) ?? null,
  error: (doc.error as ResultRecord['error'] | undefined) ?? null,
  enteredBy: doc.enteredBy ? String(doc.enteredBy) : null,
});

const toRun = (doc: Raw): RunRecord => {
  const currentTask = doc.currentTask as {
    questionId?: unknown;
    provider: ProviderId;
    question: string;
  } | null;
  return {
    id: String(doc._id),
    status: doc.status as RunRecord['status'],
    trigger: doc.trigger as RunRecord['trigger'],
    startedBy: doc.startedBy ? String(doc.startedBy) : null,
    providers: doc.providers as ProviderId[],
    skippedProviders: (doc.skippedProviders as RunRecord['skippedProviders'] | undefined) ?? [],
    total: doc.total as number,
    completed: doc.completed as number,
    failed: doc.failed as number,
    skipped: doc.skipped as number,
    currentTask: currentTask?.questionId
      ? {
          questionId: String(currentTask.questionId),
          provider: currentTask.provider,
          question: currentTask.question,
        }
      : null,
    pending: ((doc.pending as { questionId: unknown; provider: ProviderId }[] | undefined) ?? []).map(
      (t) => ({
        questionId: String(t.questionId),
        provider: t.provider,
      }),
    ),
    errors: (doc.errors as RunRecord['errors'] | undefined) ?? [],
    pauseRequested: Boolean(doc.pauseRequested),
    cancelRequested: Boolean(doc.cancelRequested),
    pauseReason: (doc.pauseReason as RunRecord['pauseReason'] | undefined) ?? null,
    resumeAfter: (doc.resumeAfter as Date | null | undefined) ?? null,
    startedAt: (doc.startedAt as Date | null | undefined) ?? null,
    finishedAt: (doc.finishedAt as Date | null | undefined) ?? null,
    heartbeatAt: (doc.heartbeatAt as Date | null | undefined) ?? null,
    lockExpiresAt: (doc.lockExpiresAt as Date | null | undefined) ?? null,
    createdAt: doc.createdAt as Date,
  };
};

const questionQuery = (filter: QuestionFilter): FilterQuery<unknown> => {
  const query: FilterQuery<unknown> = {};
  if (filter.isActive !== undefined) query.isActive = filter.isActive;
  if (filter.topic) query.topic = filter.topic;
  if (filter.search) {
    const re = new RegExp(escapeRegex(filter.search), 'i');
    query.$or = [{ question: re }, { keyword: re }];
  }
  return query;
};

const resultQuery = (filter: ResultFilter): FilterQuery<unknown> => {
  const query: FilterQuery<unknown> = {};
  if (filter.questionId) query.questionId = oid(filter.questionId);
  else if (filter.questionIds) query.questionId = { $in: filter.questionIds.map(oid) };
  if (filter.providers) query.provider = { $in: filter.providers };
  if (filter.from || filter.to) {
    query.checkedAt = {
      ...(filter.from ? { $gte: filter.from } : {}),
      ...(filter.to ? { $lte: filter.to } : {}),
    };
  }
  if (filter.excludeErrors) query.error = null;
  return query;
};

const questionPatch = (patch: Partial<QuestionInput>): Record<string, unknown> => ({
  ...patch,
  ...(patch.question !== undefined ? { key: patch.question.trim().toLowerCase() } : {}),
});

export const createMongoStore = (): VisibilityStore => ({
  async listQuestions(filter, { page, limit }) {
    const query = questionQuery(filter);
    const [docs, total] = await Promise.all([
      VisibilityQuestion.find(query)
        .sort({ order: 1, createdAt: 1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      VisibilityQuestion.countDocuments(query),
    ]);
    return { items: docs.map((d) => toQuestion(d as Raw)), total };
  },
  async allQuestions(filter = {}) {
    const docs = await VisibilityQuestion.find(questionQuery(filter)).sort({ order: 1, createdAt: 1 }).lean();
    return docs.map((d) => toQuestion(d as Raw));
  },
  countQuestions: () => VisibilityQuestion.estimatedDocumentCount(),
  async getQuestion(id) {
    const doc = await VisibilityQuestion.findById(id).lean();
    return doc ? toQuestion(doc as Raw) : null;
  },
  async createQuestion(input) {
    try {
      const doc = await VisibilityQuestion.create({ ...input, key: input.question.trim().toLowerCase() });
      return toQuestion(doc.toObject() as Raw);
    } catch (error) {
      if (isDuplicateKey(error)) throw new DuplicateError('question');
      throw error;
    }
  },
  async insertQuestions(inputs) {
    try {
      const docs = await VisibilityQuestion.insertMany(
        inputs.map((i) => ({ ...i, key: i.question.trim().toLowerCase() })),
        { ordered: false },
      );
      return docs.length;
    } catch (error) {
      // Unordered insert: duplicates are skipped, everything else was inserted.
      const inserted = (error as { insertedDocs?: unknown[] }).insertedDocs;
      if (isDuplicateKey(error) || Array.isArray(inserted)) return inserted?.length ?? 0;
      throw error;
    }
  },
  async updateQuestion(id, patch) {
    try {
      const doc = await VisibilityQuestion.findByIdAndUpdate(
        id,
        { $set: questionPatch(patch) },
        { new: true, runValidators: true },
      ).lean();
      return doc ? toQuestion(doc as Raw) : null;
    } catch (error) {
      if (isDuplicateKey(error)) throw new DuplicateError('question');
      throw error;
    }
  },

  async insertResult(result: NewResult) {
    try {
      const doc = await VisibilityResult.create({
        ...result,
        questionId: oid(result.questionId),
        runId: result.runId ? oid(result.runId) : null,
        enteredBy: result.enteredBy ? oid(result.enteredBy) : null,
      });
      return toResult(doc.toObject() as Raw);
    } catch (error) {
      if (isDuplicateKey(error)) throw new DuplicateError('result');
      throw error;
    }
  },
  async findResults(filter, { limit, skip = 0, sort }) {
    const docs = await VisibilityResult.find(resultQuery(filter))
      .sort({ checkedAt: sort === 'asc' ? 1 : -1 })
      .skip(skip)
      .limit(limit)
      .lean();
    return docs.map((d) => toResult(d as Raw));
  },
  countResults: (filter) => VisibilityResult.countDocuments(resultQuery(filter)),
  async latestResults(filter) {
    const docs = await VisibilityResult.aggregate<Raw>([
      { $match: resultQuery(filter) },
      { $sort: { checkedAt: -1 } },
      { $group: { _id: { q: '$questionId', p: '$provider' }, doc: { $first: '$$ROOT' } } },
      { $replaceRoot: { newRoot: '$doc' } },
    ]);
    return docs.map(toResult);
  },

  async createRun(input: NewRun) {
    const doc = await VisibilityRun.create({
      status: 'queued',
      trigger: input.trigger,
      startedBy: input.startedBy ? oid(input.startedBy) : null,
      providers: input.providers,
      skippedProviders: input.skippedProviders,
      total: input.pending.length,
      pending: input.pending.map((t) => ({ questionId: oid(t.questionId), provider: t.provider })),
      heartbeatAt: input.now,
      lockExpiresAt: input.lockExpiresAt,
    });
    return toRun(doc.toObject() as Raw);
  },
  async getRun(id) {
    const doc = await VisibilityRun.findById(id).lean();
    return doc ? toRun(doc as Raw) : null;
  },
  async listRuns(limit) {
    const docs = await VisibilityRun.find().sort({ createdAt: -1 }).limit(limit).lean();
    return docs.map((d) => toRun(d as Raw));
  },
  async findRunsByStatus(statuses) {
    const docs = await VisibilityRun.find({ status: { $in: statuses } })
      .sort({ createdAt: -1 })
      .lean();
    return docs.map((d) => toRun(d as Raw));
  },
  async patchRun(id, patch) {
    const { id: _id, createdAt: _createdAt, pending, currentTask, errors, ...rest } = patch;
    const set: Record<string, unknown> = { ...rest };
    if (pending) set.pending = pending.map((t) => ({ questionId: oid(t.questionId), provider: t.provider }));
    if (currentTask !== undefined) {
      set.currentTask = currentTask ? { ...currentTask, questionId: oid(currentTask.questionId) } : null;
    }
    if (errors) set.errors = errors;
    const doc = await VisibilityRun.findByIdAndUpdate(id, { $set: set }, { new: true }).lean();
    return doc ? toRun(doc as Raw) : null;
  },
  async applyProgress(id, progress: RunProgress, now) {
    const update: Record<string, unknown> = { $set: { heartbeatAt: now } };
    if (progress.remove?.length) {
      update.$pull = {
        pending: {
          $or: progress.remove.map((t) => ({ questionId: oid(t.questionId), provider: t.provider })),
        },
      };
    }
    if (progress.inc) update.$inc = progress.inc;
    if (progress.currentTask !== undefined) {
      (update.$set as Record<string, unknown>).currentTask = progress.currentTask
        ? { ...progress.currentTask, questionId: oid(progress.currentTask.questionId) }
        : null;
    }
    if (progress.addError) update.$push = { errors: { $each: [progress.addError], $slice: -50 } };
    await VisibilityRun.updateOne({ _id: oid(id) }, update);
  },
  async markStaleInterrupted(now) {
    const stale = await VisibilityRun.find({
      status: { $in: ['running', 'queued'] },
      $or: [{ lockExpiresAt: { $lt: now } }, { lockExpiresAt: null }],
    })
      .select('_id')
      .lean();
    if (stale.length === 0) return [];
    const ids = stale.map((s) => s._id);
    await VisibilityRun.updateMany(
      { _id: { $in: ids }, status: { $in: ['running', 'queued'] } },
      {
        $set: { status: 'interrupted', currentTask: null },
        $push: {
          errors: {
            $each: [
              {
                provider: null,
                code: 'interrupted',
                message: 'Run was interrupted (server stopped or lost its lock). It can be resumed.',
                at: now,
              },
            ],
            $slice: -50,
          },
        },
      },
    );
    return ids.map(String);
  },

  async acquireLock(owner, ttlMs, now) {
    try {
      const doc = await VisibilityLock.findOneAndUpdate(
        { _id: LOCK_ID, $or: [{ expiresAt: { $lte: now } }, { ownerId: owner }] },
        { $set: { ownerId: owner, expiresAt: new Date(now.getTime() + ttlMs) } },
        { upsert: true, new: true },
      ).lean();
      return doc?.ownerId === owner;
    } catch (error) {
      // Upsert collided with the existing, still-valid lock document.
      if (isDuplicateKey(error)) return false;
      throw error;
    }
  },
  async heartbeat(owner, runId, ttlMs, now) {
    const expiresAt = new Date(now.getTime() + ttlMs);
    const lock = await VisibilityLock.findOneAndUpdate(
      { _id: LOCK_ID, ownerId: owner, expiresAt: { $gt: now } },
      { $set: { expiresAt } },
    ).lean();
    if (!lock) return false;
    await VisibilityRun.updateOne(
      { _id: oid(runId) },
      { $set: { heartbeatAt: now, lockExpiresAt: expiresAt } },
    );
    return true;
  },
  async releaseLock(owner) {
    await VisibilityLock.deleteOne({ _id: LOCK_ID, ownerId: owner });
  },

  async incrementUsage(provider, now) {
    await Promise.all(
      (['daily', 'monthly'] as const).map((period) =>
        VisibilityUsage.updateOne(
          { provider, period, windowStart: quotaWindow(period, now).start },
          { $inc: { count: 1 } },
          { upsert: true },
        ),
      ),
    );
  },
  async getUsage(provider, now): Promise<QuotaCounts> {
    const [daily, monthly] = await Promise.all(
      (['daily', 'monthly'] as const).map((period) =>
        VisibilityUsage.findOne({ provider, period, windowStart: quotaWindow(period, now).start }).lean(),
      ),
    );
    return { daily: daily?.count ?? 0, monthly: monthly?.count ?? 0 };
  },

  async getSettings(): Promise<SettingsRecord> {
    const doc = await VisibilitySettings.findById(SETTINGS_ID).lean();
    return {
      schedule: (doc?.schedule as SettingsRecord['schedule'] | undefined) ?? null,
      lastScheduledSlot: doc?.lastScheduledSlot ?? null,
    };
  },
  async saveSchedule(schedule) {
    const set = Object.fromEntries(Object.entries(schedule).map(([k, v]) => [`schedule.${k}`, v]));
    const doc = await VisibilitySettings.findByIdAndUpdate(
      SETTINGS_ID,
      { $set: set },
      { upsert: true, new: true },
    ).lean();
    return {
      schedule: (doc?.schedule as SettingsRecord['schedule'] | undefined) ?? null,
      lastScheduledSlot: doc?.lastScheduledSlot ?? null,
    };
  },
  async claimScheduleSlot(slot) {
    try {
      const doc = await VisibilitySettings.findOneAndUpdate(
        { _id: SETTINGS_ID, $or: [{ lastScheduledSlot: null }, { lastScheduledSlot: { $lt: slot } }] },
        { $set: { lastScheduledSlot: slot } },
        { upsert: true, new: true },
      ).lean();
      return doc?.lastScheduledSlot?.getTime() === slot.getTime();
    } catch (error) {
      if (isDuplicateKey(error)) return false;
      throw error;
    }
  },
});
