import { parseGeminiResponse } from '../parsing/gemini.js';
import { requestJson, toProviderError } from './http.js';
import type { CheckContext, ProviderDeps, VisibilityProvider } from './types.js';

export interface GeminiConfig {
  apiKey: string | undefined;
  model: string;
}

/**
 * Gemini API with Google Search grounding (generativelanguage.googleapis.com). Sends the customer-style question
 * as-is and records whether the grounded answer names the business or cites its domain. This is the model's answer
 * through the public API, which can differ from the consumer Gemini app.
 */
export const createGeminiProvider = (config: GeminiConfig, deps: ProviderDeps): VisibilityProvider => ({
  id: 'gemini',
  label: 'Gemini',
  kind: 'ai_answer',
  minDelayMs: 4_000,
  defaultLimits: { daily: 400 },
  requiredEnv: ['GEMINI_API_KEY'],
  isConfigured: () => Boolean(config.apiKey),
  async check({ question, profile, signal }: CheckContext) {
    const apiKey = config.apiKey ?? '';
    try {
      const json = await requestJson({
        fetch: deps.fetch,
        url: `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(config.model)}:generateContent`,
        init: {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-goog-api-key': apiKey },
          body: JSON.stringify({
            contents: [{ role: 'user', parts: [{ text: question.question }] }],
            tools: [{ google_search: {} }],
          }),
        },
        signal,
        label: 'Gemini',
        credentialEnv: 'GEMINI_API_KEY',
        authText: 'Gemini API key rejected - check GEMINI_API_KEY',
        secrets: [apiKey],
        // Gemini reports an invalid key as HTTP 400 INVALID_ARGUMENT / API_KEY_INVALID.
        classify: (status, body) =>
          status === 400 && /API_KEY_INVALID|API key not valid/i.test(body) ? 'auth' : null,
      });
      return parseGeminiResponse(json, profile);
    } catch (error) {
      throw toProviderError(error, 'Gemini');
    }
  },
});
