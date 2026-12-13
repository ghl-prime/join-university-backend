import { type BingQueryRow, parseBingRows, summariseBingRows } from '../parsing/bing.js';
import { ProviderError, requestJson, toProviderError } from './http.js';
import type { CheckContext, ProviderDeps, VisibilityProvider } from './types.js';

export interface BingConfig {
  apiKey: string | undefined;
  siteUrl: string;
}

const CACHE_MS = 15 * 60_000;
const WINDOW_DAYS = 90;

/**
 * Bing Webmaster Tools `GetQueryStats`: the site's own query impressions/clicks on Bing. One API call returns all
 * queries, so it is cached for 15 minutes and each tracked keyword is matched locally (substring). The API key only
 * works for sites verified in that Bing Webmaster account. Impression data, not AI-answer data.
 */
export const createBingProvider = (config: BingConfig, deps: ProviderDeps): VisibilityProvider => {
  let cache: { rows: BingQueryRow[]; fetchedAt: number; key: string } | null = null;

  return {
    id: 'bing',
    label: 'Bing Webmaster Tools',
    kind: 'search_console',
    minDelayMs: 0,
    defaultLimits: { daily: 200 },
    requiredEnv: ['BING_WEBMASTER_API_KEY'],
    isConfigured: () => Boolean(config.apiKey),
    async check({ question, signal, now }: CheckContext) {
      const apiKey = config.apiKey ?? '';
      const cacheKey = `${apiKey}|${config.siteUrl}`;
      try {
        if (!cache || cache.key !== cacheKey || now.getTime() - cache.fetchedAt > CACHE_MS) {
          const params = new URLSearchParams({ apikey: apiKey, siteUrl: config.siteUrl });
          const json = await requestJson({
            fetch: deps.fetch,
            url: `https://ssl.bing.com/webmaster/api.svc/json/GetQueryStats?${params.toString()}`,
            init: { method: 'GET', headers: { accept: 'application/json' } },
            signal,
            label: 'Bing Webmaster Tools',
            credentialEnv: 'BING_WEBMASTER_API_KEY',
            authText: 'Bing Webmaster API key rejected - check BING_WEBMASTER_API_KEY',
            secrets: [apiKey],
            classify: (status, body) =>
              status === 400 && /InvalidApiKey|NotAuthorized|"ErrorCode"\s*:\s*(3|14)\b/.test(body)
                ? 'auth'
                : null,
          });
          const errorCode = (json as { ErrorCode?: unknown }).ErrorCode;
          if (typeof errorCode === 'number') {
            if (errorCode === 3 || errorCode === 14) {
              throw new ProviderError(
                'auth',
                'Bing Webmaster API key rejected - check BING_WEBMASTER_API_KEY',
              );
            }
            throw new ProviderError(
              'bad_request',
              `Bing Webmaster Tools returned error code ${errorCode} - check BING_WEBMASTER_SITE_URL`,
            );
          }
          cache = { rows: parseBingRows(json), fetchedAt: now.getTime(), key: cacheKey };
        }
        return summariseBingRows(cache.rows, question.keyword, now.getTime() - WINDOW_DAYS * 86_400_000);
      } catch (error) {
        const mapped = toProviderError(error, 'Bing Webmaster Tools');
        if (mapped.kind === 'auth') cache = null;
        throw mapped;
      }
    },
  };
};
