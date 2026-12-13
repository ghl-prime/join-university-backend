import { domainToASCII } from 'node:url';

/** Pure URL/domain normalisation used to compare citations with the configured business domain. */

const TRACKING_PARAMS =
  /^(utm_[a-z0-9_]+|gclid|gbraid|wbraid|fbclid|msclkid|mc_cid|mc_eid|yclid|igshid|_ga|ref_src)$/i;

/** Second-level suffixes where the registrable domain has three labels (example.co.uk). Not a full public suffix list. */
const SECOND_LEVEL_SUFFIXES = new Set([
  'co.uk',
  'org.uk',
  'ac.uk',
  'gov.uk',
  'me.uk',
  'ltd.uk',
  'plc.uk',
  'sch.uk',
  'com.au',
  'org.au',
  'edu.au',
  'co.nz',
  'co.in',
  'ac.in',
  'com.cn',
  'edu.cn',
  'com.hk',
  'com.sg',
  'com.my',
  'co.za',
  'com.ng',
  'com.pk',
  'com.tr',
  'com.br',
]);

export interface NormalisedUrl {
  /** `host/path?kept=params` — lower-case, no protocol, `www.`, fragment, trailing slash or tracking params. */
  url: string;
  host: string;
  path: string;
}

/** Lower-cased ASCII (punycode) host without `www.`, port, credentials or trailing dot; null if not a host. */
export const normaliseHost = (input: string): string | null => {
  let value = input.trim().toLowerCase();
  if (!value) return null;
  value = value.replace(/^[a-z][a-z0-9+.-]*:\/\//, '');
  value = value.replace(/^[^/?#@]*@/, '');
  value = value.split(/[/?#]/)[0] ?? '';
  value = value.replace(/:\d+$/, '').replace(/\.+$/, '');
  value = value.replace(/^www\./, '');
  if (!value || !value.includes('.')) return null;
  const ascii = domainToASCII(value);
  if (!ascii || !/^[a-z0-9.-]+$/.test(ascii) || ascii.includes('..')) return null;
  return ascii;
};

export const normaliseUrl = (input: string): NormalisedUrl | null => {
  const raw = input.trim();
  if (!raw) return null;
  let parsed: URL;
  try {
    parsed = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
  const host = normaliseHost(parsed.hostname);
  if (!host) return null;
  const path = parsed.pathname.replace(/\/+$/, '').toLowerCase();
  const kept = [...parsed.searchParams.entries()]
    .filter(([key]) => !TRACKING_PARAMS.test(key))
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, value]) => `${key.toLowerCase()}=${value}`);
  const query = kept.length > 0 ? `?${kept.join('&')}` : '';
  return { url: `${host}${path}${query}`, host, path };
};

/** Host equals the business domain or is one of its subdomains (blog.example.com for example.com). */
export const isSameSite = (host: string, businessDomain: string): boolean => {
  const h = normaliseHost(host);
  const b = normaliseHost(businessDomain);
  if (!h || !b) return false;
  return h === b || h.endsWith(`.${b}`);
};

/** example.co.uk for www.shop.example.co.uk; used to group competitors. */
export const registrableDomain = (host: string): string | null => {
  const h = normaliseHost(host);
  if (!h) return null;
  const labels = h.split('.');
  if (labels.length <= 2) return h;
  const lastTwo = labels.slice(-2).join('.');
  return SECOND_LEVEL_SUFFIXES.has(lastTwo) ? labels.slice(-3).join('.') : lastTwo;
};

/** Hosts that are search plumbing or neutral platforms rather than competitors. */
const NEUTRAL_HOSTS = new Set([
  'google.com',
  'google.co.uk',
  'bing.com',
  'duckduckgo.com',
  'vertexaisearch.cloud.google.com',
  'youtube.com',
  'facebook.com',
  'instagram.com',
  'twitter.com',
  'x.com',
  'linkedin.com',
  'tiktok.com',
  'wikipedia.org',
  'reddit.com',
  'quora.com',
  'gov.uk',
]);

export const isNeutralHost = (host: string): boolean => {
  const registrable = registrableDomain(host);
  return registrable !== null && NEUTRAL_HOSTS.has(registrable);
};

export interface BusinessProfile {
  /** Normalised business host. */
  domain: string;
  names: string[];
}

export const buildBusinessProfile = (domain: string, names: string[] | string): BusinessProfile => {
  const list = typeof names === 'string' ? names.split(',') : names;
  return {
    domain: normaliseHost(domain) ?? domain.trim().toLowerCase(),
    names: [...new Set(list.map((n) => n.trim()).filter(Boolean))],
  };
};
