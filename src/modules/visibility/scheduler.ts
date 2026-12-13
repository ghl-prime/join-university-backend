import { AppError } from '@/core/http/app-error.js';

import type { Runner, RunnerLogger } from './runner.js';
import { dueSlot } from './schedule.js';
import type { VisibilityStore } from './store/store.js';
import type { ScheduleSettings } from './visibility.types.js';

export interface SchedulerDeps {
  store: VisibilityStore;
  runner: Runner;
  effectiveSchedule: () => Promise<ScheduleSettings>;
  now?: () => Date;
  logger?: RunnerLogger;
}

/**
 * Small in-process scheduler (no cron dependency). Every tick it (1) marks runs whose heartbeat expired as
 * interrupted, (2) resumes quota-paused runs once their reset time has passed, and (3) when the weekly slot is due,
 * atomically claims it in the DB (so only one instance starts the run) and starts a run. The run lock in the DB
 * still prevents overlap with a manual run.
 */
export const createScheduler = (deps: SchedulerDeps) => {
  const { store, runner } = deps;
  const now = deps.now ?? (() => new Date());
  const log: RunnerLogger = deps.logger ?? { info() {}, warn() {}, error() {} };
  let timer: NodeJS.Timeout | undefined;
  let ticking = false;

  const tick = async (): Promise<void> => {
    if (ticking) return;
    ticking = true;
    try {
      await runner.recoverStale();
      const schedule = await deps.effectiveSchedule();
      if (!schedule.enabled) return;

      for (const run of await store.findRunsByStatus(['paused'])) {
        if (run.pauseReason === 'quota' && run.resumeAfter && run.resumeAfter <= now()) {
          await runner.resumeRun(run.id).then(
            () => {
              log.info({ runId: run.id }, 'Resumed quota-paused visibility run');
            },
            () => undefined,
          );
        }
      }

      const settings = await store.getSettings();
      const slot = dueSlot(now(), schedule, settings.lastScheduledSlot);
      if (!slot || !(await store.claimScheduleSlot(slot))) return;
      try {
        const { run } = await runner.startRun({ trigger: 'schedule', startedBy: null });
        log.info({ runId: run.id, slot: slot.toISOString() }, 'Scheduled visibility run started');
      } catch (error) {
        const reason = error instanceof AppError ? error.message : 'unexpected error';
        log.warn({ slot: slot.toISOString(), reason }, 'Scheduled visibility run was not started');
      }
    } catch (error) {
      log.error(
        { err: error instanceof Error ? error.message : 'unknown' },
        'Visibility scheduler tick failed',
      );
    } finally {
      ticking = false;
    }
  };

  return {
    tick,
    start(intervalMs = 60_000, firstTickMs = 15_000): void {
      if (timer) return;
      const first = setTimeout(() => void tick(), firstTickMs);
      first.unref();
      timer = setInterval(() => void tick(), intervalMs);
      timer.unref();
    },
    stop(): void {
      if (timer) clearInterval(timer);
      timer = undefined;
    },
  };
};

export type Scheduler = ReturnType<typeof createScheduler>;
