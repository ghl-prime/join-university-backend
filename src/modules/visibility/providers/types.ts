import type { QuotaLimits } from '../quota.js';
import type { AutoProviderId, ProviderKind } from '../visibility.constants.js';
import type { CheckOutput } from '../visibility.types.js';
import type { BusinessProfile } from '../parsing/domain.js';

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export interface CheckContext {
  question: { id: string; question: string; keyword: string };
  profile: BusinessProfile;
  signal: AbortSignal;
  now: Date;
}

/** Shared contract every automatic visibility source implements. Adapters never throw anything but ProviderError. */
export interface VisibilityProvider {
  readonly id: AutoProviderId;
  readonly label: string;
  readonly kind: ProviderKind;
  /** Minimum delay between two calls (pacing). */
  readonly minDelayMs: number;
  /** Default quota; can be overridden by VISIBILITY_QUOTA_LIMITS. */
  readonly defaultLimits: QuotaLimits;
  /** Names of the env variables needed, for "not configured" messages. */
  readonly requiredEnv: readonly string[];
  isConfigured(): boolean;
  /** Runs one check. Throws ProviderError with a sanitised, user-actionable message on failure. */
  check(context: CheckContext): Promise<CheckOutput>;
}

export interface ProviderDeps {
  fetch: FetchLike;
}
