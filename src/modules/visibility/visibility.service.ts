import { AppError } from '@/core/http/app-error.js';

import { competitorsFromLists, competitorsFromUrls, mergeCompetitors } from './parsing/competitors.js';
import { detectMention } from './parsing/mentions.js';
import { extractRank } from './parsing/rank.js';
import { truncate } from './parsing/text.js';
import type { VisibilityProvider } from './providers/types.js';
import { quotaStatus } from './quota.js';
import {
  buildLatestMatrix,
  countCompetitors,
  summariseByProvider,
  summariseOverall,
  weeklyTrends,
} from './reporting.js';
import { limitsFor, type Runner } from './runner.js';
import { nextRunAt } from './schedule.js';
import { DuplicateError, type QuestionFilter, type VisibilityStore } from './store/store.js';
import { STARTER_QUESTIONS } from './starter-questions.js';
import {
  AUTO_PROVIDERS,
  type AutoProviderId,
  MANUAL_PROVIDERS,
  MAX_COMPETITORS,
  MAX_QUESTIONS,
  MAX_SNIPPET_LENGTH,
  type ProviderId,
} from './visibility.constants.js';
import type { VisibilityConfig } from './visibility.config.js';
import type { CreateQuestionInput, ManualResultInput, UpdateQuestionInput } from './visibility.schema.js';
import type { RunRecord, ScheduleSettings } from './visibility.types.js';

export interface ServiceDeps {
  store: VisibilityStore;
  providers: Partial<Record<AutoProviderId, VisibilityProvider>>;
  config: VisibilityConfig;
  runner: Runner;
  now?: () => Date;
  /** Reloads saved credentials when the cache is stale, so provider status reflects a fresh view. */
  refreshCredentials?: () => Promise<void>;
  /** Website traffic from AI assistants (referral visits, AI crawler hits); reported separately from mentions. */
  trafficMetrics?: () => Promise<Record<string, unknown> & { available: boolean }>;
}

/** Fallback when no website analytics source is wired in: nothing is reported or invented. */
const TRAFFIC_METRICS = {
  available: false,
  note: 'No website analytics source is connected, so there is no traffic metric. It is intentionally not mixed with answer mentions.',
} as const;

const DAY_MS = 86_400_000;

export const presentRun = (run: RunRecord, withPending = false) => {
  const { pending, ...rest } = run;
  return {
    ...rest,
    pendingCount: pending.length,
    ...(withPending ? { pending } : {}),
  };
};

export const createVisibilityService = (deps: ServiceDeps) => {
  const { store, providers, config, runner } = deps;
  const now = deps.now ?? (() => new Date());

  const duplicate = (error: unknown): never => {
    if (error instanceof DuplicateError) throw AppError.conflict('That question is already being tracked');
    throw error;
  };

  // ---- Questions
  const listQuestions = (filter: QuestionFilter, page: { page: number; limit: number }) =>
    store.listQuestions(filter, page);

  const assertRoom = async (extra = 1): Promise<void> => {
    if ((await store.countQuestions()) + extra > MAX_QUESTIONS) {
      throw AppError.badRequest(`At most ${MAX_QUESTIONS} questions can be tracked`);
    }
  };

  const createQuestion = async (input: CreateQuestionInput) => {
    await assertRoom();
    return store.createQuestion(input).catch(duplicate);
  };

  const updateQuestion = async (id: string, input: UpdateQuestionInput) => {
    const row = await store.updateQuestion(id, input).catch(duplicate);
    if (!row) throw AppError.notFound('Question');
    return row;
  };

  /** Inserts the starter set only when the collection is empty; otherwise a no-op. Safe to call repeatedly. */
  const seedStarterQuestions = async () => {
    if ((await store.countQuestions()) > 0) return { inserted: 0, skipped: true };
    const inserted = await store.insertQuestions(STARTER_QUESTIONS);
    return { inserted, skipped: false };
  };

  const questionHistory = async (
    id: string,
    query: { page: number; limit: number; provider?: ProviderId; from?: Date; to?: Date },
  ) => {
    const question = await store.getQuestion(id);
    if (!question) throw AppError.notFound('Question');
    const filter = {
      questionId: id,
      ...(query.provider ? { providers: [query.provider] } : {}),
      ...(query.from ? { from: query.from } : {}),
      ...(query.to ? { to: query.to } : {}),
    };
    const [items, total] = await Promise.all([
      store.findResults(filter, { limit: query.limit, skip: (query.page - 1) * query.limit, sort: 'desc' }),
      store.countResults(filter),
    ]);
    return { question, items, total };
  };

  // ---- Manual entry (human-observed answers from assistants without a permitted API)
  const addManualResult = async (input: ManualResultInput, userId: string) => {
    const question = await store.getQuestion(input.questionId);
    if (!question) throw AppError.notFound('Question');
    const profile = config.profile;
    const text = input.answerText ?? '';
    const detected = detectMention(text, input.citations, profile);
    const mentioned = input.mentioned ?? detected.mentioned;
    if (!mentioned && input.position != null) {
      throw AppError.badRequest('A position can only be recorded when the business was mentioned');
    }
    const position =
      input.position !== undefined ? input.position : mentioned && text ? extractRank(text, profile) : null;
    const typed = input.competitors.map((name) => ({ name, domain: null }));
    const competitors = mergeCompetitors(
      typed,
      competitorsFromLists(text, profile),
      competitorsFromUrls(input.citations, profile),
    ).slice(0, MAX_COMPETITORS);
    try {
      return await store.insertResult({
        questionId: question.id,
        provider: input.provider,
        checkedAt: input.checkedAt ?? now(),
        source: 'manual',
        runId: null,
        mentioned,
        position: mentioned ? position : null,
        matchedBy: detected.matchedBy,
        citations: input.citations,
        competitors,
        snippet: truncate(input.snippet ?? text, MAX_SNIPPET_LENGTH),
        metrics: null,
        error: null,
        enteredBy: userId,
      });
    } catch (error) {
      if (error instanceof DuplicateError) {
        throw AppError.conflict('A result for this question, source and time already exists');
      }
      throw error;
    }
  };

  // ---- Providers / schedule
  const providerStatuses = async () => {
    await deps.refreshCredentials?.();
    const at = now();
    const automatic = await Promise.all(
      AUTO_PROVIDERS.map(async (id) => {
        const provider = providers[id];
        if (!provider) return { id, configured: false };
        const limits = limitsFor(provider, config);
        return {
          id,
          label: provider.label,
          kind: provider.kind,
          configured: provider.isConfigured(),
          // Names of the variables only, never values.
          requiredEnv: provider.requiredEnv,
          minDelayMs: provider.minDelayMs,
          quota: quotaStatus(limits, await store.getUsage(id, at), at),
        };
      }),
    );
    return { automatic, manual: MANUAL_PROVIDERS };
  };

  const effectiveSchedule = async (): Promise<ScheduleSettings> => {
    const settings = await store.getSettings();
    return { ...config.scheduleDefaults, ...settings.schedule };
  };

  const getSchedule = async () => {
    const schedule = await effectiveSchedule();
    const next = nextRunAt(now(), schedule);
    return { ...schedule, nextRunAt: next ? next.toISOString() : null };
  };

  const updateSchedule = async (patch: Partial<ScheduleSettings>) => {
    await store.saveSchedule(patch);
    return getSchedule();
  };

  // ---- Reports
  const overview = async () => {
    const [questions, latest, runs, providerList, schedule] = await Promise.all([
      store.allQuestions(),
      store.latestResults({ excludeErrors: true }),
      store.listRuns(1),
      providerStatuses(),
      getSchedule(),
    ]);
    const activeIds = new Set(questions.filter((q) => q.isActive).map((q) => q.id));
    const current = latest.filter((r) => activeIds.has(r.questionId));
    const lastChecked = current.reduce<Date | null>(
      (a, r) => (!a || r.checkedAt > a ? r.checkedAt : a),
      null,
    );
    return {
      business: { domain: config.profile.domain, names: config.profile.names },
      questions: { total: questions.length, active: activeIds.size },
      providers: providerList,
      lastRun: runs[0] ? presentRun(runs[0]) : null,
      lastCheckedAt: lastChecked ? lastChecked.toISOString() : null,
      overall: summariseOverall(current),
      byProvider: summariseByProvider(current),
      schedule,
      trafficMetrics: deps.trafficMetrics ? await deps.trafficMetrics() : TRAFFIC_METRICS,
    };
  };

  const latestReport = async (provider?: ProviderId) => {
    const [questions, latest] = await Promise.all([
      store.allQuestions(),
      store.latestResults({ excludeErrors: true, ...(provider ? { providers: [provider] } : {}) }),
    ]);
    return { rows: buildLatestMatrix(questions, latest), byProvider: summariseByProvider(latest) };
  };

  const trends = async (weeks: number, provider?: ProviderId) => {
    const to = now();
    const from = new Date(to.getTime() - weeks * 7 * DAY_MS);
    const results = await store.findResults(
      { from, to, excludeErrors: true, ...(provider ? { providers: [provider] } : {}) },
      { limit: 50_000, sort: 'asc' },
    );
    return { from: from.toISOString(), to: to.toISOString(), points: weeklyTrends(results, from, to) };
  };

  const competitors = async (limit: number, provider?: ProviderId) => {
    const latest = await store.latestResults({
      excludeErrors: true,
      ...(provider ? { providers: [provider] } : {}),
    });
    return { competitors: countCompetitors(latest, limit), basedOnChecks: latest.length };
  };

  // ---- Runs
  const listRuns = async (limit: number) => (await store.listRuns(limit)).map((run) => presentRun(run));

  const getRun = async (id: string) => {
    await runner.recoverStale();
    const run = await store.getRun(id);
    if (!run) throw AppError.notFound('Run');
    return presentRun(run, true);
  };

  /** The run that is active now, else the most recent one (null if there has never been one). */
  const currentRun = async () => {
    await runner.recoverStale();
    const [run] = await store.listRuns(1);
    return run ? presentRun(run, true) : null;
  };

  return {
    listQuestions,
    createQuestion,
    updateQuestion,
    seedStarterQuestions,
    questionHistory,
    addManualResult,
    providerStatuses,
    getSchedule,
    updateSchedule,
    effectiveSchedule,
    overview,
    latestReport,
    trends,
    competitors,
    listRuns,
    getRun,
    currentRun,
    startRun: runner.startRun,
    resumeRun: runner.resumeRun,
    pauseRun: runner.pauseRun,
    cancelRun: runner.cancelRun,
  };
};

export type VisibilityService = ReturnType<typeof createVisibilityService>;
