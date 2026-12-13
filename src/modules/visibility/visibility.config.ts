import { env } from '@/config/env.js';

import type { CredentialResolver } from './connections/resolver.js';

import { buildBusinessProfile, type BusinessProfile } from './parsing/domain.js';
import { createBingProvider } from './providers/bing.js';
import { createBraveProvider } from './providers/brave.js';
import { createGeminiProvider } from './providers/gemini.js';
import { createGscProvider } from './providers/gsc.js';
import type { FetchLike, VisibilityProvider } from './providers/types.js';
import { parseQuotaOverrides, type QuotaLimits } from './quota.js';
import { isValidTimezone, parseDayOfWeek } from './schedule.js';
import type { AutoProviderId, ProviderId } from './visibility.constants.js';
import type { ScheduleSettings } from './visibility.types.js';

/** Runtime configuration of the tracker, derived from env (one place so tests can supply their own). */
export interface VisibilityConfig {
  profile: BusinessProfile;
  requestTimeoutMs: number;
  maxRetries: number;
  lockTtlMs: number;
  quotaOverrides: Partial<Record<ProviderId, QuotaLimits>>;
  scheduleDefaults: ScheduleSettings;
  /** Secret values to scrub from stored/logged text. */
  secrets: string[];
}

export const loadVisibilityConfig = (): VisibilityConfig => ({
  profile: buildBusinessProfile(env.BUSINESS_DOMAIN, env.BUSINESS_NAMES),
  requestTimeoutMs: env.VISIBILITY_REQUEST_TIMEOUT_MS,
  maxRetries: env.VISIBILITY_MAX_RETRIES,
  lockTtlMs: env.VISIBILITY_LOCK_TTL_SECONDS * 1000,
  quotaOverrides: parseQuotaOverrides(env.VISIBILITY_QUOTA_LIMITS),
  scheduleDefaults: {
    enabled: env.VISIBILITY_SCHEDULE_ENABLED,
    dayOfWeek: parseDayOfWeek(env.VISIBILITY_SCHEDULE_DAY),
    hour: env.VISIBILITY_SCHEDULE_HOUR,
    timezone: isValidTimezone(env.VISIBILITY_SCHEDULE_TIMEZONE)
      ? env.VISIBILITY_SCHEDULE_TIMEZONE
      : 'Europe/London',
  },
  secrets: [
    env.GEMINI_API_KEY,
    env.SEARCH_API_KEY,
    env.GSC_PRIVATE_KEY,
    env.GSC_CLIENT_EMAIL,
    env.BING_WEBMASTER_API_KEY,
  ].filter((value): value is string => Boolean(value)),
});

export const createEnvProviders = (
  fetchImpl: FetchLike = fetch,
): Record<AutoProviderId, VisibilityProvider> => {
  const deps = { fetch: fetchImpl };
  return {
    gemini: createGeminiProvider({ apiKey: env.GEMINI_API_KEY, model: env.GEMINI_MODEL }, deps),
    brave: createBraveProvider({ apiKey: env.SEARCH_API_KEY }, deps),
    gsc: createGscProvider(
      { siteUrl: env.GSC_SITE_URL, clientEmail: env.GSC_CLIENT_EMAIL, privateKey: env.GSC_PRIVATE_KEY },
      deps,
    ),
    bing: createBingProvider(
      {
        apiKey: env.BING_WEBMASTER_API_KEY,
        siteUrl: env.BING_WEBMASTER_SITE_URL ?? `https://${env.BUSINESS_DOMAIN}/`,
      },
      deps,
    ),
  };
};

const splitNames = (value: string | undefined): string => value ?? '';

/** Business profile from saved values (database first) with the env defaults; rebuilt only when the inputs change. */
const createLiveProfile = (credentials: CredentialResolver): (() => BusinessProfile) => {
  let last: { key: string; profile: BusinessProfile } | null = null;
  return () => {
    const domain = credentials.value('business', 'domain') ?? env.BUSINESS_DOMAIN;
    const names = splitNames(credentials.value('business', 'names') ?? env.BUSINESS_NAMES);
    const key = `${domain}|${names}`;
    if (!last || last.key !== key) last = { key, profile: buildBusinessProfile(domain, names) };
    return last.profile;
  };
};

/**
 * Config whose business profile and secret list follow the saved credentials (getters, so every read sees the
 * latest cached values). Everything else comes from env as before.
 */
export const createLiveConfig = (credentials: CredentialResolver): VisibilityConfig => {
  const base = loadVisibilityConfig();
  const profile = createLiveProfile(credentials);
  return Object.defineProperties(base, {
    profile: { get: profile, enumerable: true },
    secrets: { get: () => credentials.secretValues(), enumerable: true },
  });
};

/** Adapters that read their credentials from the resolver on every call (database first, env fallback). */
export const createLiveProviders = (
  credentials: CredentialResolver,
  fetchImpl: FetchLike = fetch,
): Record<AutoProviderId, VisibilityProvider> => {
  const deps = { fetch: fetchImpl };
  const profile = createLiveProfile(credentials);
  return {
    gemini: createGeminiProvider(
      {
        get apiKey() {
          return credentials.value('gemini', 'apiKey');
        },
        get model() {
          return credentials.value('gemini', 'model') ?? env.GEMINI_MODEL;
        },
      },
      deps,
    ),
    brave: createBraveProvider(
      {
        get apiKey() {
          return credentials.value('brave', 'apiKey');
        },
      },
      deps,
    ),
    gsc: createGscProvider(
      {
        get siteUrl() {
          return credentials.value('gsc', 'siteUrl');
        },
        get clientEmail() {
          return credentials.value('gsc', 'clientEmail');
        },
        get privateKey() {
          return credentials.value('gsc', 'privateKey');
        },
      },
      deps,
    ),
    bing: createBingProvider(
      {
        get apiKey() {
          return credentials.value('bing', 'apiKey');
        },
        get siteUrl() {
          return credentials.value('bing', 'siteUrl') ?? `https://${profile().domain}/`;
        },
      },
      deps,
    ),
  };
};
