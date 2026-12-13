import { buildBusinessProfile } from '../../parsing/domain.js';
import { ProviderError } from '../../providers/http.js';
import type { CheckContext, VisibilityProvider } from '../../providers/types.js';
import type { QuotaLimits } from '../../quota.js';
import { createRunner, type Runner } from '../../runner.js';
import type { AutoProviderId } from '../../visibility.constants.js';
import type { VisibilityConfig } from '../../visibility.config.js';
import type { CheckOutput } from '../../visibility.types.js';
import { createMemoryStore } from './memory-store.js';

export const testConfig = (overrides: Partial<VisibilityConfig> = {}): VisibilityConfig => ({
  profile: buildBusinessProfile('londonlanguageclub.co.uk', ['London Language Club', 'LLC']),
  requestTimeoutMs: 5_000,
  maxRetries: 2,
  lockTtlMs: 120_000,
  quotaOverrides: {},
  scheduleDefaults: { enabled: false, dayOfWeek: 1, hour: 6, timezone: 'Europe/London' },
  secrets: ['top-secret-value'],
  ...overrides,
});

export const okOutput = (overrides: Partial<CheckOutput> = {}): CheckOutput => ({
  mentioned: true,
  position: 2,
  matchedBy: ['name'],
  citations: ['https://www.londonlanguageclub.co.uk/'],
  competitors: [{ name: 'Study Group', domain: null }],
  snippet: 'ok',
  metrics: null,
  ...overrides,
});

export type Behaviour = (ctx: CheckContext, call: number) => CheckOutput | Promise<CheckOutput>;

/** A scripted provider: no network, behaviour per call. */
export const fakeProvider = (
  id: AutoProviderId,
  behaviour: Behaviour = () => okOutput(),
  options: { configured?: boolean; limits?: QuotaLimits; minDelayMs?: number } = {},
): VisibilityProvider & { calls: number } => {
  const provider = {
    id,
    label: `Fake ${id}`,
    kind: 'ai_answer' as const,
    minDelayMs: options.minDelayMs ?? 0,
    defaultLimits: options.limits ?? {},
    requiredEnv: [`${id.toUpperCase()}_KEY`],
    calls: 0,
    isConfigured: () => options.configured ?? true,
    async check(ctx: CheckContext) {
      provider.calls += 1;
      return behaviour(ctx, provider.calls);
    },
  };
  return provider;
};

export const failWith = (
  kind: ConstructorParameters<typeof ProviderError>[0],
  message = 'boom',
  retryAfterMs?: number,
) => new ProviderError(kind, message, retryAfterMs === undefined ? {} : { retryAfterMs });

export const makeQuestions = async (store: ReturnType<typeof createMemoryStore>, count: number) => {
  for (let i = 0; i < count; i += 1) {
    await store.createQuestion({
      question: `Question number ${i + 1} about studying in the UK?`,
      keyword: `keyword ${i + 1}`,
      topic: 'general',
      isActive: true,
      order: i,
    });
  }
};

export interface Harness {
  store: ReturnType<typeof createMemoryStore>;
  runner: Runner;
  sleeps: number[];
  clock: { now: Date; advance(ms: number): void };
}

export const createHarness = (
  providers: Partial<Record<AutoProviderId, VisibilityProvider>>,
  config: VisibilityConfig = testConfig(),
): Harness => {
  const store = createMemoryStore();
  const sleeps: number[] = [];
  const clock = {
    now: new Date('2026-02-10T12:00:00Z'),
    advance(ms: number) {
      clock.now = new Date(clock.now.getTime() + ms);
    },
  };
  const runner = createRunner({
    store,
    providers,
    config,
    now: () => clock.now,
    sleep: (ms) => {
      sleeps.push(ms);
      return Promise.resolve();
    },
    random: () => 0,
  });
  return { store, runner, sleeps, clock };
};
