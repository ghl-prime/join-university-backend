/**
 * Strips credentials from any text that may be stored, logged or returned: the exact secret values the app was
 * configured with, plus common key shapes (query `key=`/`apikey=`, bearer tokens, Google API keys, PEM blocks).
 */
const PATTERNS: [RegExp, string][] = [
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, '[redacted]'],
  [/([?&](?:key|apikey|api_key|access_token|token)=)[^&\s"']+/gi, '$1[redacted]'],
  [/(bearer\s+)[A-Za-z0-9._~+/=-]{8,}/gi, '$1[redacted]'],
  [/AIza[0-9A-Za-z_-]{20,}/g, '[redacted]'],
  [/(x-goog-api-key|x-subscription-token)["':=\s]+[^\s"',}]+/gi, '$1: [redacted]'],
];

export const redactSecrets = (text: string, secrets: readonly (string | undefined)[] = []): string => {
  let out = text;
  for (const secret of secrets) {
    if (secret && secret.length >= 6) out = out.split(secret).join('[redacted]');
  }
  for (const [pattern, replacement] of PATTERNS) out = out.replace(pattern, replacement);
  return out;
};

/** Short, single-line, secret-free message safe to store and show to admins. */
export const safeMessage = (
  text: string,
  secrets: readonly (string | undefined)[] = [],
  max = 300,
): string => {
  const clean = redactSecrets(text, secrets).replace(/\s+/g, ' ').trim();
  return clean.length <= max ? clean : `${clean.slice(0, max - 1)}…`;
};
