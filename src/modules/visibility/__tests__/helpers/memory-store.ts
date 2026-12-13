import { randomBytes } from 'node:crypto';

import { type QuotaCounts, quotaWindow } from '../../quota.js';
import {
  DuplicateError,
  type NewResult,
  type NewRun,
  type QuestionFilter,
  type QuestionInput,
  type ResultFilter,
  type RunProgress,
  type VisibilityStore,
} from '../../store/store.js';
import type { ProviderId } from '../../visibility.constants.js';
import type {
  QuestionRecord,
  ResultRecord,
  RunRecord,
  ScheduleSettings,
  SettingsRecord,
} from '../../visibility.types.js';

const newId = (): string => randomBytes(12).toString('hex');

/** In-memory VisibilityStore with the same semantics as the Mongo one (unique keys, atomic lock). Test double only. */
export const createMemoryStore = (): VisibilityStore & {
  data: { questions: QuestionRecord[]; results: ResultRecord[]; runs: RunRecord[] };
  lock: { ownerId: string; expiresAt: Date } | null;
} => {
  const questions: QuestionRecord[] = [];
  const results: ResultRecord[] = [];
  const runs: RunRecord[] = [];
  const usage = new Map<string, number>();
  let settings: SettingsRecord = { schedule: null, lastScheduledSlot: null };
  const state: { lock: { ownerId: string; expiresAt: Date } | null } = { lock: null };

  const matches = (r: ResultRecord, f: ResultFilter): boolean =>
    (!f.questionId || r.questionId === f.questionId) &&
    (!f.questionIds || f.questionIds.includes(r.questionId)) &&
    (!f.providers || f.providers.includes(r.provider)) &&
    (!f.from || r.checkedAt >= f.from) &&
    (!f.to || r.checkedAt <= f.to) &&
    (!f.excludeErrors || r.error === null);

  const questionMatches = (q: QuestionRecord, f: QuestionFilter): boolean =>
    (f.isActive === undefined || q.isActive === f.isActive) &&
    (!f.topic || q.topic === f.topic) &&
    (!f.search || `${q.question} ${q.keyword}`.toLowerCase().includes(f.search.toLowerCase()));

  const sortedQuestions = () => [...questions].sort((a, b) => a.order - b.order);
  const hasQuestion = (text: string, exceptId?: string) =>
    questions.some((q) => q.id !== exceptId && q.question.trim().toLowerCase() === text.trim().toLowerCase());

  const store: VisibilityStore = {
    listQuestions(filter, { page, limit }) {
      const all = sortedQuestions().filter((q) => questionMatches(q, filter));
      return Promise.resolve({ items: all.slice((page - 1) * limit, page * limit), total: all.length });
    },
    allQuestions: (filter = {}) =>
      Promise.resolve(sortedQuestions().filter((q) => questionMatches(q, filter))),
    countQuestions: () => Promise.resolve(questions.length),
    getQuestion: (id) => Promise.resolve(questions.find((q) => q.id === id) ?? null),
    createQuestion(input) {
      if (hasQuestion(input.question)) return Promise.reject(new DuplicateError('question'));
      const record: QuestionRecord = { id: newId(), ...input, createdAt: new Date(), updatedAt: new Date() };
      questions.push(record);
      return Promise.resolve(record);
    },
    insertQuestions(inputs: QuestionInput[]) {
      let inserted = 0;
      for (const input of inputs) {
        if (hasQuestion(input.question)) continue;
        questions.push({ id: newId(), ...input, createdAt: new Date(), updatedAt: new Date() });
        inserted += 1;
      }
      return Promise.resolve(inserted);
    },
    updateQuestion(id, patch) {
      const q = questions.find((x) => x.id === id);
      if (!q) return Promise.resolve(null);
      if (patch.question && hasQuestion(patch.question, id))
        return Promise.reject(new DuplicateError('question'));
      Object.assign(q, patch, { updatedAt: new Date() });
      return Promise.resolve(q);
    },

    insertResult(result: NewResult) {
      const clash = results.some(
        (r) =>
          (r.questionId === result.questionId &&
            r.provider === result.provider &&
            r.checkedAt.getTime() === result.checkedAt.getTime()) ||
          (result.runId !== null &&
            r.runId === result.runId &&
            r.questionId === result.questionId &&
            r.provider === result.provider),
      );
      if (clash) return Promise.reject(new DuplicateError('result'));
      const record: ResultRecord = { id: newId(), ...result };
      results.push(record);
      return Promise.resolve(record);
    },
    findResults(filter, { limit, skip = 0, sort }) {
      const rows = results
        .filter((r) => matches(r, filter))
        .sort((a, b) => (sort === 'asc' ? 1 : -1) * (a.checkedAt.getTime() - b.checkedAt.getTime()));
      return Promise.resolve(rows.slice(skip, skip + limit));
    },
    countResults: (filter) => Promise.resolve(results.filter((r) => matches(r, filter)).length),
    latestResults(filter) {
      const latest = new Map<string, ResultRecord>();
      for (const r of results.filter((x) => matches(x, filter))) {
        const key = `${r.questionId}:${r.provider}`;
        const current = latest.get(key);
        if (!current || r.checkedAt > current.checkedAt) latest.set(key, r);
      }
      return Promise.resolve([...latest.values()]);
    },

    createRun(input: NewRun) {
      const run: RunRecord = {
        id: newId(),
        status: 'queued',
        trigger: input.trigger,
        startedBy: input.startedBy,
        providers: input.providers,
        skippedProviders: input.skippedProviders,
        total: input.pending.length,
        completed: 0,
        failed: 0,
        skipped: 0,
        currentTask: null,
        pending: [...input.pending],
        errors: [],
        pauseRequested: false,
        cancelRequested: false,
        pauseReason: null,
        resumeAfter: null,
        startedAt: null,
        finishedAt: null,
        heartbeatAt: input.now,
        lockExpiresAt: input.lockExpiresAt,
        createdAt: input.now,
      };
      runs.unshift(run);
      return Promise.resolve({ ...run });
    },
    getRun: (id) => {
      const run = runs.find((r) => r.id === id);
      return Promise.resolve(run ? structuredClone(run) : null);
    },
    listRuns: (limit) => Promise.resolve(runs.slice(0, limit).map((r) => structuredClone(r))),
    findRunsByStatus: (statuses) =>
      Promise.resolve(runs.filter((r) => statuses.includes(r.status)).map((r) => structuredClone(r))),
    patchRun(id, patch) {
      const run = runs.find((r) => r.id === id);
      if (!run) return Promise.resolve(null);
      Object.assign(run, patch);
      return Promise.resolve(structuredClone(run));
    },
    applyProgress(id, progress: RunProgress, now) {
      const run = runs.find((r) => r.id === id);
      if (!run) return Promise.resolve();
      run.heartbeatAt = now;
      if (progress.remove) {
        run.pending = run.pending.filter(
          (t) => !progress.remove?.some((x) => x.questionId === t.questionId && x.provider === t.provider),
        );
      }
      if (progress.inc) {
        run.completed += progress.inc.completed ?? 0;
        run.failed += progress.inc.failed ?? 0;
        run.skipped += progress.inc.skipped ?? 0;
      }
      if (progress.currentTask !== undefined) run.currentTask = progress.currentTask;
      if (progress.addError) run.errors = [...run.errors, progress.addError].slice(-50);
      return Promise.resolve();
    },
    markStaleInterrupted(now) {
      const ids: string[] = [];
      for (const run of runs) {
        if (
          (run.status === 'running' || run.status === 'queued') &&
          (!run.lockExpiresAt || run.lockExpiresAt < now)
        ) {
          run.status = 'interrupted';
          run.currentTask = null;
          run.errors = [
            ...run.errors,
            {
              provider: null,
              code: 'interrupted',
              message: 'Run was interrupted (server stopped or lost its lock). It can be resumed.',
              at: now,
            },
          ];
          ids.push(run.id);
        }
      }
      return Promise.resolve(ids);
    },

    acquireLock(owner, ttlMs, now) {
      if (state.lock && state.lock.expiresAt > now && state.lock.ownerId !== owner)
        return Promise.resolve(false);
      state.lock = { ownerId: owner, expiresAt: new Date(now.getTime() + ttlMs) };
      return Promise.resolve(true);
    },
    heartbeat(owner, runId, ttlMs, now) {
      if (!state.lock || state.lock.ownerId !== owner || state.lock.expiresAt <= now)
        return Promise.resolve(false);
      state.lock.expiresAt = new Date(now.getTime() + ttlMs);
      const run = runs.find((r) => r.id === runId);
      if (run) {
        run.heartbeatAt = now;
        run.lockExpiresAt = state.lock.expiresAt;
      }
      return Promise.resolve(true);
    },
    releaseLock(owner) {
      if (state.lock?.ownerId === owner) state.lock = null;
      return Promise.resolve();
    },

    incrementUsage(provider: ProviderId, now) {
      for (const period of ['daily', 'monthly'] as const) {
        const key = `${provider}:${period}:${quotaWindow(period, now).start.toISOString()}`;
        usage.set(key, (usage.get(key) ?? 0) + 1);
      }
      return Promise.resolve();
    },
    getUsage(provider, now): Promise<QuotaCounts> {
      const get = (period: 'daily' | 'monthly') =>
        usage.get(`${provider}:${period}:${quotaWindow(period, now).start.toISOString()}`) ?? 0;
      return Promise.resolve({ daily: get('daily'), monthly: get('monthly') });
    },

    getSettings: () => Promise.resolve({ ...settings }),
    saveSchedule(schedule: Partial<ScheduleSettings>) {
      settings = { ...settings, schedule: { ...settings.schedule, ...schedule } };
      return Promise.resolve({ ...settings });
    },
    claimScheduleSlot(slot) {
      if (settings.lastScheduledSlot && settings.lastScheduledSlot >= slot) return Promise.resolve(false);
      settings = { ...settings, lastScheduledSlot: slot };
      return Promise.resolve(true);
    },
  };

  const result = Object.assign(store, {
    data: { questions, results, runs },
    lock: null as typeof state.lock,
  });
  Object.defineProperty(result, 'lock', { get: () => state.lock });
  return result;
};
