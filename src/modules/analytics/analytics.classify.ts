/**
 * Pure classification helpers for the cookieless visitor analytics: traffic source, bot / crawler detection,
 * coarse user-agent families and path normalisation. No I/O, so everything here is unit-tested directly.
 */

export const CHANNELS = ['direct', 'search', 'social', 'ai', 'email', 'campaign', 'referral', 'internal'] as const;
export type Channel = (typeof CHANNELS)[number];

export interface SourceInfo {
  channel: Channel;
  /** Friendly source name ("Google", "ChatGPT", "newsletter"), null for direct traffic. */
  name: string | null;
  /** Referrer host without `www.`, null when there is no (external) referrer. */
  referrerHost: string | null;
}

type HostRule = readonly [pattern: string | RegExp, name: string];

/** AI assistants that send visitors (referrer host or `utm_source`). Checked before search (gemini.google.com). */
export const AI_ASSISTANTS: readonly HostRule[] = [
  ['chatgpt.com', 'ChatGPT'],
  ['chat.openai.com', 'ChatGPT'],
  ['openai.com', 'ChatGPT'],
  ['perplexity.ai', 'Perplexity'],
  ['gemini.google.com', 'Gemini'],
  ['bard.google.com', 'Gemini'],
  ['copilot.microsoft.com', 'Copilot'],
  ['copilot.cloud.microsoft', 'Copilot'],
  ['claude.ai', 'Claude'],
  ['poe.com', 'Poe'],
  ['you.com', 'You.com'],
  ['phind.com', 'Phind'],
  ['meta.ai', 'Meta AI'],
  ['chat.deepseek.com', 'DeepSeek'],
  ['deepseek.com', 'DeepSeek'],
  ['grok.com', 'Grok'],
  ['chat.mistral.ai', 'Mistral Le Chat'],
  ['chat.qwen.ai', 'Qwen'],
  ['kimi.com', 'Kimi'],
];

export const SEARCH_ENGINES: readonly HostRule[] = [
  [/(^|\.)google\.[a-z.]{2,6}$/, 'Google'],
  ['bing.com', 'Bing'],
  ['duckduckgo.com', 'DuckDuckGo'],
  ['yahoo.com', 'Yahoo'],
  ['ecosia.org', 'Ecosia'],
  ['search.brave.com', 'Brave Search'],
  [/(^|\.)yandex\.[a-z.]{2,6}$/, 'Yandex'],
  ['baidu.com', 'Baidu'],
  ['startpage.com', 'Startpage'],
  ['qwant.com', 'Qwant'],
  ['kagi.com', 'Kagi'],
  ['ask.com', 'Ask'],
  ['naver.com', 'Naver'],
  ['seznam.cz', 'Seznam'],
  ['aol.com', 'AOL'],
];

export const SOCIAL_NETWORKS: readonly HostRule[] = [
  ['facebook.com', 'Facebook'],
  ['fb.com', 'Facebook'],
  ['fb.me', 'Facebook'],
  ['instagram.com', 'Instagram'],
  ['linkedin.com', 'LinkedIn'],
  ['lnkd.in', 'LinkedIn'],
  ['x.com', 'X (Twitter)'],
  ['twitter.com', 'X (Twitter)'],
  ['t.co', 'X (Twitter)'],
  ['tiktok.com', 'TikTok'],
  ['youtube.com', 'YouTube'],
  ['youtu.be', 'YouTube'],
  [/(^|\.)pinterest\.[a-z.]{2,6}$/, 'Pinterest'],
  ['reddit.com', 'Reddit'],
  ['whatsapp.com', 'WhatsApp'],
  ['wa.me', 'WhatsApp'],
  ['t.me', 'Telegram'],
  ['telegram.org', 'Telegram'],
  ['snapchat.com', 'Snapchat'],
  ['threads.net', 'Threads'],
  ['threads.com', 'Threads'],
  ['quora.com', 'Quora'],
  ['bsky.app', 'Bluesky'],
];

export const EMAIL_CLIENTS: readonly HostRule[] = [
  ['mail.google.com', 'Gmail'],
  ['outlook.live.com', 'Outlook'],
  ['outlook.office.com', 'Outlook'],
  ['outlook.office365.com', 'Outlook'],
  ['mail.yahoo.com', 'Yahoo Mail'],
];

const matchHost = (host: string, rules: readonly HostRule[]): string | null => {
  for (const [pattern, name] of rules) {
    if (typeof pattern === 'string' ? host === pattern || host.endsWith(`.${pattern}`) : pattern.test(host))
      return name;
  }
  return null;
};

/** Lower-cased host without `www.` / `m.` / `l.` prefixes, or null for anything that is not a URL. */
export const hostOf = (url: string | null | undefined): string | null => {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    if (parsed.protocol === 'android-app:') return parsed.hostname.toLowerCase() || null;
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    return parsed.hostname.toLowerCase().replace(/^(www\d?|m|l|lm)\./, '') || null;
  } catch {
    return null;
  }
};

const ANDROID_APPS: Record<string, readonly [Channel, string]> = {
  'com.google.android.gm': ['email', 'Gmail'],
  'com.google.android.googlequicksearchbox': ['search', 'Google'],
  'com.linkedin.android': ['social', 'LinkedIn'],
  'com.facebook.katana': ['social', 'Facebook'],
  'com.instagram.android': ['social', 'Instagram'],
  'com.openai.chatgpt': ['ai', 'ChatGPT'],
};

/** Classifies a utm_source that is a known host or name ("chatgpt.com", "google", "facebook"). */
const classifyUtmSource = (source: string): Pick<SourceInfo, 'channel' | 'name'> | null => {
  const value = source.toLowerCase().replace(/^www\./, '');
  const asHost = value.includes('.') ? value : `${value}.com`;
  const ai = matchHost(asHost, AI_ASSISTANTS);
  if (ai) return { channel: 'ai', name: ai };
  const search = matchHost(asHost, SEARCH_ENGINES);
  if (search) return { channel: 'search', name: search };
  const social = matchHost(asHost, SOCIAL_NETWORKS);
  if (social) return { channel: 'social', name: social };
  return null;
};

export interface ClassifyInput {
  referrer?: string | null;
  utmSource?: string | null;
  utmMedium?: string | null;
  /** Hosts of this website (without www.), so self-referrals count as internal. */
  siteHosts?: readonly string[];
}

const EMAIL_HINT = /e-?mail|newsletter|mailchimp|brevo|sendgrid/i;
const PAID_MEDIUM = /cpc|ppc|paid|display|banner|affiliate/;

/**
 * Source of a visit. AI assistant hints win (ChatGPT adds `utm_source=chatgpt.com`), then email / campaign tags,
 * then the referrer host (AI, search, social, email clients, other). No referrer means direct.
 */
export const classifySource = ({ referrer, utmSource, utmMedium, siteHosts = [] }: ClassifyInput): SourceInfo => {
  const host = hostOf(referrer);
  const external = host && !siteHosts.some((h) => host === h || host.endsWith(`.${h}`)) ? host : null;
  const medium = utmMedium?.toLowerCase() ?? '';
  const source = utmSource?.trim() ?? '';

  if (source) {
    const known = classifyUtmSource(source);
    if (known?.channel === 'ai') return { ...known, referrerHost: external };
    if (EMAIL_HINT.test(medium) || EMAIL_HINT.test(source))
      return { channel: 'email', name: source, referrerHost: external };
    if (known && !PAID_MEDIUM.test(medium)) return { ...known, referrerHost: external };
    return { channel: 'campaign', name: source, referrerHost: external };
  }
  if (EMAIL_HINT.test(medium)) return { channel: 'email', name: null, referrerHost: external };

  if (host && !external) return { channel: 'internal', name: null, referrerHost: null };
  if (!external) return { channel: 'direct', name: null, referrerHost: null };

  const app = ANDROID_APPS[external];
  if (app) return { channel: app[0], name: app[1], referrerHost: external };
  const ai = matchHost(external, AI_ASSISTANTS);
  if (ai) return { channel: 'ai', name: ai, referrerHost: external };
  const search = matchHost(external, SEARCH_ENGINES);
  if (search) return { channel: 'search', name: search, referrerHost: external };
  const social = matchHost(external, SOCIAL_NETWORKS);
  if (social) return { channel: 'social', name: social, referrerHost: external };
  const mail = matchHost(external, EMAIL_CLIENTS);
  if (mail) return { channel: 'email', name: mail, referrerHost: external };
  return { channel: 'referral', name: external, referrerHost: external };
};

// ------------------------------------------------------------------------------------------- Crawlers & bots

export type CrawlerCategory = 'ai_training' | 'ai_search' | 'ai_user' | 'search' | 'social';

export interface CrawlerRule {
  name: string;
  pattern: RegExp;
  category: CrawlerCategory;
  /** True for AI crawlers / AI user agents (fed to the AI visibility overview). */
  ai: boolean;
}

/** Known AI and search crawlers. More specific names come first (Applebot-Extended before Applebot). */
export const CRAWLERS: readonly CrawlerRule[] = [
  { name: 'GPTBot', pattern: /GPTBot/i, category: 'ai_training', ai: true },
  { name: 'OAI-SearchBot', pattern: /OAI-SearchBot/i, category: 'ai_search', ai: true },
  { name: 'ChatGPT-User', pattern: /ChatGPT-User/i, category: 'ai_user', ai: true },
  { name: 'Claude-User', pattern: /Claude-User/i, category: 'ai_user', ai: true },
  { name: 'Claude-SearchBot', pattern: /Claude-SearchBot/i, category: 'ai_search', ai: true },
  { name: 'ClaudeBot', pattern: /ClaudeBot|anthropic-ai|Claude-Web/i, category: 'ai_training', ai: true },
  { name: 'Perplexity-User', pattern: /Perplexity-User/i, category: 'ai_user', ai: true },
  { name: 'PerplexityBot', pattern: /PerplexityBot/i, category: 'ai_search', ai: true },
  { name: 'Google-Extended', pattern: /Google-Extended/i, category: 'ai_training', ai: true },
  { name: 'Google-CloudVertexBot', pattern: /Google-CloudVertexBot/i, category: 'ai_training', ai: true },
  { name: 'Applebot-Extended', pattern: /Applebot-Extended/i, category: 'ai_training', ai: true },
  { name: 'CCBot', pattern: /CCBot/i, category: 'ai_training', ai: true },
  { name: 'Bytespider', pattern: /Bytespider/i, category: 'ai_training', ai: true },
  { name: 'Amazonbot', pattern: /Amazonbot/i, category: 'ai_search', ai: true },
  { name: 'Meta-ExternalAgent', pattern: /meta-externalagent/i, category: 'ai_training', ai: true },
  { name: 'Meta-ExternalFetcher', pattern: /meta-externalfetcher/i, category: 'ai_user', ai: true },
  { name: 'DuckAssistBot', pattern: /DuckAssistBot/i, category: 'ai_user', ai: true },
  { name: 'MistralAI-User', pattern: /MistralAI-User/i, category: 'ai_user', ai: true },
  { name: 'YouBot', pattern: /YouBot/i, category: 'ai_search', ai: true },
  { name: 'cohere-ai', pattern: /cohere-ai|cohere-training/i, category: 'ai_training', ai: true },
  { name: 'Diffbot', pattern: /Diffbot/i, category: 'ai_training', ai: true },
  { name: 'Googlebot', pattern: /Googlebot|Google-InspectionTool|Storebot-Google/i, category: 'search', ai: false },
  { name: 'Bingbot', pattern: /bingbot|BingPreview|adidxbot/i, category: 'search', ai: false },
  { name: 'Applebot', pattern: /Applebot/i, category: 'search', ai: false },
  { name: 'DuckDuckBot', pattern: /DuckDuckBot/i, category: 'search', ai: false },
  { name: 'YandexBot', pattern: /YandexBot/i, category: 'search', ai: false },
  { name: 'Baiduspider', pattern: /Baiduspider/i, category: 'search', ai: false },
  { name: 'facebookexternalhit', pattern: /facebookexternalhit|facebookcatalog/i, category: 'social', ai: false },
  { name: 'LinkedInBot', pattern: /LinkedInBot/i, category: 'social', ai: false },
  { name: 'Twitterbot', pattern: /Twitterbot/i, category: 'social', ai: false },
];

export const matchCrawler = (userAgent: string | null | undefined): CrawlerRule | null => {
  if (!userAgent) return null;
  return CRAWLERS.find((c) => c.pattern.test(userAgent)) ?? null;
};

const BOT_PATTERN =
  /bot\b|bot\/|crawl|spider|slurp|archiver|headless|lighthouse|pagespeed|gtmetrix|pingdom|uptime|monitor|phantomjs|puppeteer|playwright|selenium|webdriver|python-requests|python-urllib|aiohttp|httpx|curl\/|wget|libwww|httpclient|okhttp|axios|node-fetch|undici|go-http-client|java\/|scrapy|preview|embedly|whatsapp|telegrambot|discordbot|ia_archiver|semrush|ahrefs|mj12bot|dotbot|petalbot|dataforseo|screaming frog/i;

/** True for crawlers, link previewers, monitors and scripted clients (and an empty or absurd user agent). */
export const isBot = (userAgent: string | null | undefined): boolean => {
  if (!userAgent || userAgent.length < 20 || userAgent.length > 1000) return true;
  return Boolean(matchCrawler(userAgent)) || BOT_PATTERN.test(userAgent);
};

// ------------------------------------------------------------------------------------------- User-agent families

export type DeviceType = 'desktop' | 'mobile' | 'tablet';

export const browserFamily = (ua: string): string => {
  if (/Edg(e|A|iOS)?\//.test(ua)) return 'Edge';
  if (/OPR\/|Opera/.test(ua)) return 'Opera';
  if (/SamsungBrowser/.test(ua)) return 'Samsung Internet';
  if (/Firefox\/|FxiOS/.test(ua)) return 'Firefox';
  if (/CriOS|Chrome\//.test(ua)) return 'Chrome';
  if (/Safari\//.test(ua)) return 'Safari';
  return 'Other';
};

export const osFamily = (ua: string): string => {
  if (/iPhone|iPad|iPod/.test(ua)) return 'iOS';
  if (/Android/.test(ua)) return 'Android';
  if (/Windows/.test(ua)) return 'Windows';
  if (/CrOS/.test(ua)) return 'ChromeOS';
  if (/Mac OS X|Macintosh/.test(ua)) return 'macOS';
  if (/Linux/.test(ua)) return 'Linux';
  return 'Other';
};

/** Screen width (CSS px) decides; the user agent is the fallback. */
export const deviceType = (screenWidth: number | null | undefined, ua: string): DeviceType => {
  if (screenWidth && screenWidth > 0) {
    if (screenWidth < 768) return 'mobile';
    if (screenWidth < 1024) return 'tablet';
    return 'desktop';
  }
  if (/iPad|Tablet|Android(?!.*Mobile)/.test(ua)) return 'tablet';
  if (/Mobi|iPhone|Android/.test(ua)) return 'mobile';
  return 'desktop';
};

// ------------------------------------------------------------------------------------------- Paths

/** Paths never recorded: the dashboard, auth screens, API and framework internals. */
export const EXCLUDED_PATH = /^\/(dashboard|login|admin|api|_next|forgot-password|reset-password)(\/|$)/i;

export interface NormalisedUrl {
  path: string;
  utmSource: string | null;
  utmMedium: string | null;
  utmCampaign: string | null;
}

const utm = (params: URLSearchParams, key: string): string | null => {
  const value = params.get(key)?.trim().slice(0, 100);
  return value ? value : null;
};

/**
 * Splits `/path?query#hash` into a clean path (lower-case, no query or hash, no trailing slash, max 300 chars) and the utm_*
 * values. Every other query parameter is dropped. Returns null for anything that is not a site path.
 */
export const normaliseUrl = (raw: string): NormalisedUrl | null => {
  if (!raw.startsWith('/') || raw.startsWith('//')) return null;
  let parsed: URL;
  try {
    parsed = new URL(raw, 'http://site.invalid');
  } catch {
    return null;
  }
  let path = parsed.pathname;
  try {
    path = decodeURI(path);
  } catch {
    // keep the encoded form
  }
  path = path.length > 1 ? path.replace(/\/+$/, '') : path;
  return {
    path: (path || '/').toLowerCase().slice(0, 300),
    utmSource: utm(parsed.searchParams, 'utm_source'),
    utmMedium: utm(parsed.searchParams, 'utm_medium'),
    utmCampaign: utm(parsed.searchParams, 'utm_campaign'),
  };
};

/** Referrer reduced to origin + path (the query can carry personal data). */
export const cleanReferrer = (referrer: string | null | undefined): string | null => {
  if (!referrer) return null;
  try {
    const url = new URL(referrer);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return `${url.protocol}//${url.hostname}`;
    return `${url.origin}${url.pathname}`.slice(0, 300);
  } catch {
    return null;
  }
};
