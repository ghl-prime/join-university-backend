import type { ProviderId, RunStatus } from './visibility.constants.js';

export interface Competitor {
  name: string;
  domain: string | null;
}

export interface Metrics {
  clicks?: number;
  impressions?: number;
  ctr?: number;
  avgPosition?: number;
  [key: string]: unknown;
}

/** What a provider adapter returns for one question (before it is stored). */
export interface CheckOutput {
  mentioned: boolean;
  /** 1-based rank/position when it can be determined without guessing; otherwise null. */
  position: number | null;
  matchedBy: ('name' | 'domain' | 'citation')[];
  citations: string[];
  competitors: Competitor[];
  snippet: string;
  metrics: Metrics | null;
}

export interface ResultError {
  code: string;
  message: string;
}

export interface ResultRecord extends CheckOutput {
  id: string;
  questionId: string;
  provider: ProviderId;
  checkedAt: Date;
  source: 'automatic' | 'manual';
  runId: string | null;
  error: ResultError | null;
  enteredBy: string | null;
}

export interface QuestionRecord {
  id: string;
  question: string;
  keyword: string;
  topic: string;
  isActive: boolean;
  order: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface TaskRef {
  questionId: string;
  provider: ProviderId;
}

export interface RunError {
  provider: ProviderId | null;
  code: string;
  message: string;
  at: Date;
}

export interface RunRecord {
  id: string;
  status: RunStatus;
  trigger: 'manual' | 'schedule';
  startedBy: string | null;
  providers: ProviderId[];
  skippedProviders: { provider: ProviderId; reason: string }[];
  total: number;
  completed: number;
  failed: number;
  skipped: number;
  currentTask: (TaskRef & { question: string }) | null;
  pending: TaskRef[];
  errors: RunError[];
  pauseRequested: boolean;
  cancelRequested: boolean;
  pauseReason: 'user' | 'quota' | null;
  resumeAfter: Date | null;
  startedAt: Date | null;
  finishedAt: Date | null;
  heartbeatAt: Date | null;
  lockExpiresAt: Date | null;
  createdAt: Date;
}

export interface ScheduleSettings {
  enabled: boolean;
  /** 0 (Sunday) - 6 (Saturday). */
  dayOfWeek: number;
  hour: number;
  timezone: string;
}

export interface SettingsRecord {
  schedule: Partial<ScheduleSettings> | null;
  lastScheduledSlot: Date | null;
}
