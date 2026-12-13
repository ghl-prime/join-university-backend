import type { QuotaCounts } from '../quota.js';
import type { ProviderId, RunStatus } from '../visibility.constants.js';
import type {
  QuestionRecord,
  ResultRecord,
  RunError,
  RunRecord,
  ScheduleSettings,
  SettingsRecord,
  TaskRef,
} from '../visibility.types.js';

/** Thrown by a store when a unique index would be violated. */
export class DuplicateError extends Error {
  constructor(readonly what: string) {
    super(`Duplicate ${what}`);
    this.name = 'DuplicateError';
  }
}

export interface QuestionInput {
  question: string;
  keyword: string;
  topic: string;
  isActive: boolean;
  order: number;
}

export interface QuestionFilter {
  isActive?: boolean;
  topic?: string;
  search?: string;
}

export interface ResultFilter {
  questionId?: string;
  questionIds?: string[];
  providers?: ProviderId[];
  from?: Date;
  to?: Date;
  excludeErrors?: boolean;
}

export type NewResult = Omit<ResultRecord, 'id'>;

export interface NewRun {
  trigger: RunRecord['trigger'];
  startedBy: string | null;
  providers: ProviderId[];
  skippedProviders: RunRecord['skippedProviders'];
  pending: TaskRef[];
  lockExpiresAt: Date;
  now: Date;
}

export interface RunProgress {
  remove?: TaskRef[];
  inc?: { completed?: number; failed?: number; skipped?: number };
  currentTask?: RunRecord['currentTask'];
  addError?: RunError;
}

/**
 * Persistence boundary of the tracker. The Mongoose implementation is used at runtime; tests use an in-memory
 * double with the same semantics (unique keys, atomic lock).
 */
export interface VisibilityStore {
  // Questions
  listQuestions(
    filter: QuestionFilter,
    page: { page: number; limit: number },
  ): Promise<{ items: QuestionRecord[]; total: number }>;
  allQuestions(filter?: QuestionFilter): Promise<QuestionRecord[]>;
  countQuestions(): Promise<number>;
  getQuestion(id: string): Promise<QuestionRecord | null>;
  createQuestion(input: QuestionInput): Promise<QuestionRecord>;
  /** Inserts every question whose text is not stored yet; returns how many were inserted. */
  insertQuestions(inputs: QuestionInput[]): Promise<number>;
  updateQuestion(id: string, patch: Partial<QuestionInput>): Promise<QuestionRecord | null>;

  // Results
  insertResult(result: NewResult): Promise<ResultRecord>;
  findResults(
    filter: ResultFilter,
    options: { limit: number; skip?: number; sort: 'asc' | 'desc' },
  ): Promise<ResultRecord[]>;
  countResults(filter: ResultFilter): Promise<number>;
  /** Most recent result per question + provider (errors excluded when asked). */
  latestResults(
    filter: Pick<ResultFilter, 'providers' | 'questionIds' | 'excludeErrors'>,
  ): Promise<ResultRecord[]>;

  // Runs
  createRun(input: NewRun): Promise<RunRecord>;
  getRun(id: string): Promise<RunRecord | null>;
  listRuns(limit: number): Promise<RunRecord[]>;
  findRunsByStatus(statuses: RunStatus[]): Promise<RunRecord[]>;
  patchRun(id: string, patch: Partial<RunRecord>): Promise<RunRecord | null>;
  applyProgress(id: string, progress: RunProgress, now: Date): Promise<void>;
  /** Marks running/queued runs whose lock expired as interrupted; returns their ids. */
  markStaleInterrupted(now: Date): Promise<string[]>;

  // Lock (single document, atomic)
  acquireLock(owner: string, ttlMs: number, now: Date): Promise<boolean>;
  /** Extends the lock and the run's heartbeat; false when this owner no longer holds the lock. */
  heartbeat(owner: string, runId: string, ttlMs: number, now: Date): Promise<boolean>;
  releaseLock(owner: string): Promise<void>;

  // Quota counters
  incrementUsage(provider: ProviderId, now: Date): Promise<void>;
  getUsage(provider: ProviderId, now: Date): Promise<QuotaCounts>;

  // Settings
  getSettings(): Promise<SettingsRecord>;
  saveSchedule(schedule: Partial<ScheduleSettings>): Promise<SettingsRecord>;
  /** Atomically records `slot` as started; false if it (or a later one) was already claimed. */
  claimScheduleSlot(slot: Date): Promise<boolean>;
}
