import { randomUUID } from 'node:crypto';

import { AppError } from '@/core/http/app-error.js';

import { ProviderError } from './providers/http.js';
import type { VisibilityProvider } from './providers/types.js';
import { type QuotaLimits, quotaStatus } from './quota.js';
import { redactSecrets, safeMessage } from './redact.js';
import { DuplicateError, type VisibilityStore } from './store/store.js';
import { AUTO_PROVIDERS, type AutoProviderId, type ProviderId } from './visibility.constants.js';
import type { VisibilityConfig } from './visibility.config.js';
import type { QuestionRecord, RunError, RunRecord, TaskRef } from './visibility.types.js';

export interface RunnerLogger {
  info(obj: object, msg: string): void;
  warn(obj: object, msg: string): void;
  error(obj: object, msg: string): void;
}

export interface RunnerDeps {
  store: VisibilityStore;
  providers: Partial<Record<AutoProviderId, VisibilityProvider>>;
  config: VisibilityConfig;
  now?: () => Date;
  sleep?: (ms: number) => Promise<void>;
  random?: () => number;
  logger?: RunnerLogger;
}

export interface StartRunOptions {
  trigger: RunRecord['trigger'];
  startedBy: string | null;
  providers?: AutoProviderId[];
  questionIds?: string[];
}

export interface StartedRun {
  run: RunRecord;
  /** Resolves when the run stops (completed, paused, ...). Never rejects; the HTTP layer does not await it. */
  done: Promise<void>;
}

type Blocked = { reason: 'quota' | 'auth' | 'unavailable'; until: Date | null };

const BACKOFF_BASE_MS = 1_000;
const BACKOFF_CAP_MS = 60_000;
const UNAVAILABLE_AFTER = 3;

export const limitsFor = (provider: VisibilityProvider, config: VisibilityConfig): QuotaLimits =>
  config.quotaOverrides[provider.id] ?? provider.defaultLimits;

export const createRunner = (deps: RunnerDeps) => {
  const { store, providers, config } = deps;
  const now = deps.now ?? (() => new Date());
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const random = deps.random ?? Math.random;
  const log: RunnerLogger = deps.logger ?? { info() {}, warn() {}, error() {} };
  const active = new Map<string, { token: string }>();
  let stopping = false;

  const clean = (text: string) => safeMessage(text, config.secrets);

  const recoverStale = async (): Promise<string[]> => {
    const ids = await store.markStaleInterrupted(now());
    if (ids.length > 0) log.warn({ runs: ids }, 'Visibility runs marked interrupted (heartbeat expired)');
    return ids;
  };

  const pendingTasks = (questions: QuestionRecord[], providerIds: AutoProviderId[]): TaskRef[] =>
    questions.flatMap((q) => providerIds.map((provider) => ({ questionId: q.id, provider })));

  const execute = async (runId: string, token: string): Promise<void> => {
    const blocked = new Map<ProviderId, Blocked>();
    const lastCall = new Map<ProviderId, number>();
    const failures = new Map<ProviderId, number>();
    const questions = new Map<string, QuestionRecord | null>();
    let lockLost = false;

    active.set(runId, { token });
    const beat = setInterval(
      () => {
        store
          .heartbeat(token, runId, config.lockTtlMs, now())
          .then((ok) => {
            if (!ok) lockLost = true;
          })
          .catch(() => undefined);
      },
      Math.max(1_000, Math.floor(config.lockTtlMs / 3)),
    );
    beat.unref();

    const addError = (provider: ProviderId | null, code: string, message: string): Promise<void> =>
      store.applyProgress(runId, { addError: { provider, code, message: clean(message), at: now() } }, now());

    const getQuestion = async (id: string): Promise<QuestionRecord | null> => {
      if (!questions.has(id)) questions.set(id, await store.getQuestion(id));
      return questions.get(id) ?? null;
    };

    const storeError = async (task: TaskRef, error: RunError['code'], message: string): Promise<void> => {
      try {
        await store.insertResult({
          questionId: task.questionId,
          provider: task.provider,
          checkedAt: now(),
          source: 'automatic',
          runId,
          mentioned: false,
          position: null,
          matchedBy: [],
          citations: [],
          competitors: [],
          snippet: '',
          metrics: null,
          error: { code: error, message: clean(message) },
          enteredBy: null,
        });
      } catch (e) {
        if (!(e instanceof DuplicateError)) throw e;
      }
    };

    /** Drops every remaining task of a provider from the run (counted as skipped). */
    const dropProvider = async (run: RunRecord, provider: ProviderId, except: TaskRef): Promise<void> => {
      const remove = run.pending.filter((t) => t.provider === provider && t.questionId !== except.questionId);
      await store.applyProgress(runId, { remove, inc: { skipped: remove.length } }, now());
    };

    const runTask = async (run: RunRecord, task: TaskRef): Promise<void> => {
      const provider = providers[task.provider as AutoProviderId];
      const question = await getQuestion(task.questionId);
      if (!question?.isActive || !provider?.isConfigured()) {
        await store.applyProgress(runId, { remove: [task], inc: { skipped: 1 } }, now());
        return;
      }

      const limits = limitsFor(provider, config);
      const status = quotaStatus(limits, await store.getUsage(provider.id, now()), now());
      if (status.exhausted) {
        blocked.set(provider.id, {
          reason: 'quota',
          until: status.availableAt ? new Date(status.availableAt) : null,
        });
        await addError(
          provider.id,
          'quota_exhausted',
          `${provider.label} quota reached; resumes after ${status.availableAt}`,
        );
        return;
      }

      await store.applyProgress(runId, { currentTask: { ...task, question: question.question } }, now());

      const wait = (lastCall.get(provider.id) ?? 0) + provider.minDelayMs - now().getTime();
      if (wait > 0) await sleep(wait);

      for (let attempt = 0; ; attempt += 1) {
        await store.incrementUsage(provider.id, now());
        const controller = new AbortController();
        const timer = setTimeout(() => {
          controller.abort();
        }, config.requestTimeoutMs);
        lastCall.set(provider.id, now().getTime());
        try {
          const output = await provider.check({
            question: { id: question.id, question: question.question, keyword: question.keyword },
            profile: config.profile,
            signal: controller.signal,
            now: now(),
          });
          clearTimeout(timer);
          failures.set(provider.id, 0);
          try {
            await store.insertResult({
              ...output,
              snippet: clean(output.snippet),
              questionId: task.questionId,
              provider: provider.id,
              checkedAt: now(),
              source: 'automatic',
              runId,
              error: null,
              enteredBy: null,
            });
          } catch (e) {
            if (!(e instanceof DuplicateError)) throw e;
          }
          await store.applyProgress(runId, { remove: [task], inc: { completed: 1 } }, now());
          return;
        } catch (error) {
          clearTimeout(timer);
          const failure =
            error instanceof ProviderError
              ? error
              : new ProviderError('bad_request', `${provider.label} check failed unexpectedly`);
          const message = clean(failure.message);

          if (failure.kind === 'auth') {
            // Invalid credentials are never retried: stop using this provider for the whole run.
            blocked.set(provider.id, { reason: 'auth', until: null });
            await storeError(task, 'auth', message);
            await store.applyProgress(runId, { remove: [task], inc: { failed: 1 } }, now());
            await dropProvider(run, provider.id, task);
            await addError(provider.id, 'auth', message);
            return;
          }
          if (failure.retryable && attempt < config.maxRetries) {
            const backoff = Math.min(
              BACKOFF_CAP_MS,
              failure.retryAfterMs ?? BACKOFF_BASE_MS * 2 ** attempt * (1 + random() * 0.25),
            );
            await sleep(backoff);
            continue;
          }
          if (failure.kind === 'rate_limited') {
            // Still throttled after the retries: keep the work pending and try again after a pause.
            const until = new Date(now().getTime() + Math.max(failure.retryAfterMs ?? 0, 15 * 60_000));
            blocked.set(provider.id, { reason: 'quota', until });
            await addError(provider.id, 'rate_limited', message);
            return;
          }
          await storeError(task, failure.kind, message);
          await store.applyProgress(runId, { remove: [task], inc: { failed: 1 } }, now());
          await addError(provider.id, failure.kind, message);
          if (failure.kind === 'transient') {
            const count = (failures.get(provider.id) ?? 0) + 1;
            failures.set(provider.id, count);
            if (count >= UNAVAILABLE_AFTER) {
              blocked.set(provider.id, { reason: 'unavailable', until: null });
              await dropProvider(run, provider.id, task);
              await addError(
                provider.id,
                'provider_unavailable',
                `${provider.label} kept failing; skipped for this run`,
              );
            }
          }
          return;
        }
      }
    };

    try {
      for (;;) {
        const run = await store.getRun(runId);
        if (!run) return;
        if (lockLost) {
          await store.patchRun(runId, { status: 'interrupted', currentTask: null });
          return;
        }
        if (stopping) {
          await store.patchRun(runId, { status: 'interrupted', currentTask: null });
          await addError(null, 'interrupted', 'Server shut down during the run. It can be resumed.');
          return;
        }
        if (run.cancelRequested) {
          await store.patchRun(runId, {
            status: 'cancelled',
            pending: [],
            currentTask: null,
            finishedAt: now(),
            cancelRequested: false,
          });
          return;
        }
        if (run.pauseRequested) {
          await store.patchRun(runId, {
            status: 'paused',
            pauseReason: 'user',
            pauseRequested: false,
            currentTask: null,
          });
          return;
        }
        const next = run.pending.find((t) => !blocked.has(t.provider));
        if (!next) {
          if (run.pending.length > 0) {
            const untils = [...blocked.values()].map((b) => b.until?.getTime() ?? 0);
            const resumeAfter = new Date(Math.max(...untils, now().getTime()));
            await store.patchRun(runId, {
              status: 'paused',
              pauseReason: 'quota',
              resumeAfter,
              currentTask: null,
            });
          } else {
            await store.patchRun(runId, {
              status: run.completed > 0 ? 'completed' : 'failed',
              currentTask: null,
              finishedAt: now(),
            });
          }
          return;
        }
        await runTask(run, next);
      }
    } catch (error) {
      log.error(
        { runId, err: error instanceof Error ? redactSecrets(error.message, config.secrets) : 'unknown' },
        'Visibility run crashed',
      );
      await store
        .patchRun(runId, { status: 'failed', currentTask: null, finishedAt: now() })
        .then(() => addError(null, 'internal', 'The run stopped because of an unexpected error'))
        .catch(() => undefined);
    } finally {
      clearInterval(beat);
      active.delete(runId);
      await store.releaseLock(token).catch(() => undefined);
    }
  };

  const startRun = async (options: StartRunOptions): Promise<StartedRun> => {
    await recoverStale();
    const requested = options.providers ?? [...AUTO_PROVIDERS];
    const usable: AutoProviderId[] = [];
    const skippedProviders: RunRecord['skippedProviders'] = [];
    for (const id of requested) {
      const provider = providers[id];
      if (provider?.isConfigured()) usable.push(id);
      else {
        skippedProviders.push({
          provider: id,
          reason: `not configured (set ${provider?.requiredEnv.join(', ') ?? id})`,
        });
      }
    }
    if (usable.length === 0) {
      throw AppError.badRequest(
        'No visibility provider is configured. Set at least one provider key; see the README.',
        {
          skippedProviders,
        },
      );
    }
    const all = await store.allQuestions({ isActive: true });
    const questions = options.questionIds ? all.filter((q) => options.questionIds?.includes(q.id)) : all;
    if (questions.length === 0) throw AppError.badRequest('There are no active questions to check.');

    const token = randomUUID();
    if (!(await store.acquireLock(token, config.lockTtlMs, now()))) {
      throw AppError.conflict('A visibility run is already in progress', { code: 'RUN_IN_PROGRESS' });
    }
    try {
      const created = await store.createRun({
        trigger: options.trigger,
        startedBy: options.startedBy,
        providers: usable,
        skippedProviders,
        pending: pendingTasks(questions, usable),
        lockExpiresAt: new Date(now().getTime() + config.lockTtlMs),
        now: now(),
      });
      const run = (await store.patchRun(created.id, { status: 'running', startedAt: now() })) ?? created;
      return { run, done: execute(run.id, token) };
    } catch (error) {
      await store.releaseLock(token);
      throw error;
    }
  };

  const resumeRun = async (runId: string): Promise<StartedRun> => {
    await recoverStale();
    const run = await store.getRun(runId);
    if (!run) throw AppError.notFound('Run');
    if (run.status !== 'paused' && run.status !== 'interrupted') {
      throw AppError.conflict(`Only paused or interrupted runs can be resumed (this one is ${run.status})`);
    }
    const token = randomUUID();
    if (!(await store.acquireLock(token, config.lockTtlMs, now()))) {
      throw AppError.conflict('A visibility run is already in progress', { code: 'RUN_IN_PROGRESS' });
    }
    try {
      const resumed = await store.patchRun(runId, {
        status: 'running',
        pauseRequested: false,
        cancelRequested: false,
        pauseReason: null,
        resumeAfter: null,
        finishedAt: null,
        heartbeatAt: now(),
        lockExpiresAt: new Date(now().getTime() + config.lockTtlMs),
      });
      if (!resumed) throw AppError.notFound('Run');
      return { run: resumed, done: execute(runId, token) };
    } catch (error) {
      await store.releaseLock(token);
      throw error;
    }
  };

  const pauseRun = async (runId: string): Promise<RunRecord> => {
    const run = await store.getRun(runId);
    if (!run) throw AppError.notFound('Run');
    if (run.status !== 'running' && run.status !== 'queued') {
      throw AppError.conflict(`Only a running run can be paused (this one is ${run.status})`);
    }
    return (await store.patchRun(runId, { pauseRequested: true })) ?? run;
  };

  const cancelRun = async (runId: string): Promise<RunRecord> => {
    const run = await store.getRun(runId);
    if (!run) throw AppError.notFound('Run');
    if (run.status === 'running' || run.status === 'queued') {
      return (await store.patchRun(runId, { cancelRequested: true })) ?? run;
    }
    if (run.status === 'paused' || run.status === 'interrupted') {
      return (
        (await store.patchRun(runId, {
          status: 'cancelled',
          pending: [],
          finishedAt: now(),
          currentTask: null,
        })) ?? run
      );
    }
    throw AppError.conflict(`This run is already ${run.status}`);
  };

  /** Called on shutdown: running work stops after its current call and is marked interrupted (resumable). */
  const shutdown = (): void => {
    stopping = true;
  };

  return {
    startRun,
    resumeRun,
    pauseRun,
    cancelRun,
    recoverStale,
    shutdown,
    isRunning: () => active.size > 0,
  };
};

export type Runner = ReturnType<typeof createRunner>;
