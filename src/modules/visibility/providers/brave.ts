import { parseBraveResponse } from '../parsing/brave.js';
import { requestJson, toProviderError } from './http.js';
import type { CheckContext, ProviderDeps, VisibilityProvider } from './types.js';

export interface BraveConfig {
  apiKey: string | undefined;
}

/**
 * Brave Search API (api.search.brave.com): organic web results for the tracked keyword. Tells us where (if at all)
 * the business domain ranks in the first 20 results; says nothing about AI assistants.
 */
export const createBraveProvider = (config: BraveConfig, deps: ProviderDeps): VisibilityProvider => ({
  id: 'brave',
  label: 'Brave Search',
  kind: 'web_search',
  minDelayMs: 1_100,
  defaultLimits: { monthly: 2_000 },
  requiredEnv: ['SEARCH_API_KEY'],
  isConfigured: () => Boolean(config.apiKey),
  async check({ question, profile, signal }: CheckContext) {
    const apiKey = config.apiKey ?? '';
    const params = new URLSearchParams({
      q: question.keyword,
      count: '20',
      country: 'GB',
      search_lang: 'en',
    });
    try {
      const json = await requestJson({
        fetch: deps.fetch,
        url: `https://api.search.brave.com/res/v1/web/search?${params.toString()}`,
        init: { method: 'GET', headers: { accept: 'application/json', 'x-subscription-token': apiKey } },
        signal,
        label: 'Brave Search',
        credentialEnv: 'SEARCH_API_KEY',
        authText: 'Search API key rejected - check SEARCH_API_KEY',
        secrets: [apiKey],
      });
      return parseBraveResponse(json, profile);
    } catch (error) {
      throw toProviderError(error, 'Brave Search');
    }
  },
});
