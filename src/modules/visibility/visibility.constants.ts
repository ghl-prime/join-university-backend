/** Provider ids. Automatic ones have an adapter; manual ones are only ever entered by a person. */
export const AUTO_PROVIDERS = ['gemini', 'brave', 'gsc', 'bing'] as const;
export type AutoProviderId = (typeof AUTO_PROVIDERS)[number];

/** Consumer assistants without a permitted API: a human observes the answer and types it in. Never automated. */
export const MANUAL_PROVIDERS = [
  'chatgpt',
  'claude',
  'perplexity',
  'copilot',
  'google_ai_overviews',
  'gemini_app',
  'other',
] as const;
export type ManualProviderId = (typeof MANUAL_PROVIDERS)[number];

export const ALL_PROVIDERS = [...AUTO_PROVIDERS, ...MANUAL_PROVIDERS] as const;
export type ProviderId = (typeof ALL_PROVIDERS)[number];

/** ai_answer: generated answer; web_search: organic results; search_console: first-party impression data. */
export type ProviderKind = 'ai_answer' | 'web_search' | 'search_console';

export const PROVIDER_KIND: Record<ProviderId, ProviderKind> = {
  gemini: 'ai_answer',
  brave: 'web_search',
  gsc: 'search_console',
  bing: 'search_console',
  chatgpt: 'ai_answer',
  claude: 'ai_answer',
  perplexity: 'ai_answer',
  copilot: 'ai_answer',
  google_ai_overviews: 'ai_answer',
  gemini_app: 'ai_answer',
  other: 'ai_answer',
};

export const RUN_STATUSES = [
  'queued',
  'running',
  'paused',
  'completed',
  'failed',
  'interrupted',
  'cancelled',
] as const;
export type RunStatus = (typeof RUN_STATUSES)[number];

export const MAX_QUESTIONS = 200;
export const MAX_SNIPPET_LENGTH = 500;
export const MAX_CITATIONS = 30;
export const MAX_COMPETITORS = 20;
export const MAX_RUN_ERRORS = 50;
