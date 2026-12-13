/**
 * Pure helpers for the Visitors analytics: where a visit came from (channel + source),
 * what device/browser it used, whether its user agent is a bot, and which crawler a
 * user agent belongs to. No database access here, so these are easy to unit test.
 */

export const CHANNELS = ['Direct', 'Search', 'AI', 'Social', 'Email', 'Paid', 'Referral'] as const;
export type Channel = (typeof CHANNELS)[number];

export type UtmTags = {
  source?: string;
  medium?: string;
  campaign?: string;
  term?: string;
  content?: string;
};
export type ClickIds = { gclid?: boolean; msclkid?: boolean; fbclid?: boolean };

/** Known referrers, matched against the referrer host (or utm_source). Order matters: first match wins. */
const SOURCE_RULES: { test: RegExp; name: string; channel: Channel }[] = [
  // AI assistants (before Google/Bing so gemini.google.com and copilot are not counted as search).
  {
    test: /(^|\.)(chatgpt\.com|chat\.openai\.com|openai\.com)$|^chatgpt(\.com)?$/,
    name: 'ChatGPT',
    channel: 'AI',
  },
  { test: /(^|\.)perplexity\.ai$|^perplexity$/, name: 'Perplexity', channel: 'AI' },
  { test: /(^|\.)claude\.ai$|^claude(\.ai)?$/, name: 'Claude', channel: 'AI' },
  { test: /^(gemini|bard)\.google\.com$|^gemini$/, name: 'Gemini', channel: 'AI' },
  { test: /^copilot\.microsoft\.com$|^copilot$|^edgeservices\.bing\.com$/, name: 'Copilot', channel: 'AI' },
  { test: /(^|\.)deepseek\.com$/, name: 'DeepSeek', channel: 'AI' },
  { test: /(^|\.)grok\.com$|^grok$/, name: 'Grok', channel: 'AI' },
  { test: /(^|\.)meta\.ai$/, name: 'Meta AI', channel: 'AI' },
  {
    test: /(^|\.)(you\.com|phind\.com|poe\.com|chat\.mistral\.ai|kagi\.com\/assistant)$/,
    name: 'AI assistant',
    channel: 'AI',
  },

  // Email clients.
  { test: /^mail\.google\.com$|^com\.google\.android\.gm$/, name: 'Gmail', channel: 'Email' },
  {
    test: /(^|\.)(outlook\.live\.com|outlook\.office\.com|outlook\.office365\.com)$/,
    name: 'Outlook',
    channel: 'Email',
  },
  { test: /^mail\.yahoo\.com$/, name: 'Yahoo Mail', channel: 'Email' },

  // Search engines.
  { test: /^search\.brave\.com$|^brave$/, name: 'Brave Search', channel: 'Search' },
  {
    test: /(^|\.)google\.[a-z.]+$|^com\.google\.android\.googlequicksearchbox$|^google$/,
    name: 'Google',
    channel: 'Search',
  },
  { test: /(^|\.)bing\.com$|^bing$/, name: 'Bing', channel: 'Search' },
  { test: /(^|\.)duckduckgo\.com$|^duckduckgo$/, name: 'DuckDuckGo', channel: 'Search' },
  { test: /(^|\.)search\.yahoo\.com$|(^|\.)yahoo\.com$|^yahoo$/, name: 'Yahoo', channel: 'Search' },
  { test: /(^|\.)baidu\.com$/, name: 'Baidu', channel: 'Search' },
  { test: /(^|\.)yandex\.[a-z.]+$/, name: 'Yandex', channel: 'Search' },
  { test: /(^|\.)ecosia\.org$/, name: 'Ecosia', channel: 'Search' },
  { test: /(^|\.)startpage\.com$/, name: 'Startpage', channel: 'Search' },
  { test: /(^|\.)qwant\.com$/, name: 'Qwant', channel: 'Search' },
  { test: /(^|\.)aol\.com$/, name: 'AOL', channel: 'Search' },

  // Social networks (including Android app referrers like android-app://com.linkedin.android).
  {
    test: /(^|\.)(facebook\.com|fb\.com|fb\.me)$|^com\.facebook\.(katana|orca)$|^facebook$|^fb$/,
    name: 'Facebook',
    channel: 'Social',
  },
  {
    test: /(^|\.)instagram\.com$|^com\.instagram\.android$|^instagram$|^ig$/,
    name: 'Instagram',
    channel: 'Social',
  },
  {
    test: /(^|\.)(linkedin\.com|lnkd\.in)$|^com\.linkedin\.android$|^linkedin$/,
    name: 'LinkedIn',
    channel: 'Social',
  },
  {
    test: /^(t\.co|x\.com|twitter\.com|mobile\.twitter\.com)$|^twitter$|^x$/,
    name: 'X (Twitter)',
    channel: 'Social',
  },
  {
    test: /(^|\.)(youtube\.com|youtu\.be)$|^com\.google\.android\.youtube$|^youtube$/,
    name: 'YouTube',
    channel: 'Social',
  },
  { test: /(^|\.)reddit\.com$|^reddit$/, name: 'Reddit', channel: 'Social' },
  { test: /(^|\.)pinterest\.[a-z.]+$|^pinterest$/, name: 'Pinterest', channel: 'Social' },
  { test: /(^|\.)tiktok\.com$|^tiktok$/, name: 'TikTok', channel: 'Social' },
  { test: /(^|\.)nextdoor\.com$|^nextdoor$/, name: 'Nextdoor', channel: 'Social' },
  { test: /(^|\.)threads\.(net|com)$/, name: 'Threads', channel: 'Social' },
  { test: /(^|\.)whatsapp\.com$|^com\.whatsapp$/, name: 'WhatsApp', channel: 'Social' },
];

const PAID_MEDIUM =
  /^(cpc|ppc|paid|paidsearch|paid_search|paid-social|paid_social|paidsocial|cpm|display|ads?)$/i;
const EMAIL_MEDIUM = /^(e-?mail|newsletter)$/i;
const SOCIAL_MEDIUM = /^(social|social-network|social-media|sm|organic_social)$/i;

/** "https://www.google.com/search?q=x" → "google.com"; "android-app://com.linkedin.android/" → "com.linkedin.android". */
export function referrerHost(referrer?: string) {
  if (!referrer) return '';
  try {
    return new URL(referrer).hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return '';
  }
}

function matchRule(value: string) {
  const v = value.toLowerCase().replace(/^www\./, '');
  return SOURCE_RULES.find((r) => r.test.test(v));
}

/**
 * Channel and source of a visit. UTM tags and ad click IDs win over the referrer,
 * because apps and in-app browsers often strip the referrer.
 */
export function classifySource(input: {
  referrer?: string;
  siteHosts: string[];
  utm: UtmTags;
  clickIds: ClickIds;
}) {
  const { utm, clickIds } = input;
  let host = referrerHost(input.referrer);
  // A referrer from this website means "no outside referrer" (e.g. a reload after a long pause).
  if (host && input.siteHosts.some((h) => host === h || host.endsWith(`.${h}`))) host = '';

  const utmSource = utm.source?.trim().toLowerCase() ?? '';
  const rule = (host && matchRule(host)) || (utmSource && matchRule(utmSource)) || undefined;
  const sourceName = rule?.name ?? (host || utm.source?.trim() || '');

  if (clickIds.gclid) return { channel: 'Paid' as Channel, source: 'Google Ads' };
  if (clickIds.msclkid) return { channel: 'Paid' as Channel, source: 'Microsoft Ads' };
  if (utm.medium && PAID_MEDIUM.test(utm.medium))
    return { channel: 'Paid' as Channel, source: sourceName || 'Paid' };
  if (utm.medium && EMAIL_MEDIUM.test(utm.medium))
    return { channel: 'Email' as Channel, source: sourceName || 'Email' };
  if (utm.medium && SOCIAL_MEDIUM.test(utm.medium))
    return { channel: 'Social' as Channel, source: sourceName || 'Social' };
  if (rule) return { channel: rule.channel, source: rule.name };
  if (clickIds.fbclid) return { channel: 'Social' as Channel, source: 'Facebook' };
  if (host) return { channel: 'Referral' as Channel, source: host };
  if (utmSource) return { channel: 'Referral' as Channel, source: utm.source?.trim() || utmSource };
  return { channel: 'Direct' as Channel, source: 'Direct' };
}

// ── User agent ──────────────────────────────────────────────────────────────

/** Anything that announces itself as automated. Real browsers never match this. */
const BOT_UA =
  /bot\b|bot\/|crawl|spider|slurp|scrape|headless|lighthouse|pagespeed|gtmetrix|pingdom|uptime|monitor|preview|facebookexternalhit|embedly|python|curl\/|wget|httpclient|okhttp|java\/|go-http|axios|node-fetch|undici|phantomjs|puppeteer|playwright|selenium|scrapy|feedfetcher|validator|^mozilla\/5\.0$/i;

export function isBotUserAgent(ua: string) {
  return !ua.trim() || BOT_UA.test(ua);
}

export function parseUserAgent(ua: string) {
  const device = /iPad|Tablet|PlayBook|Silk|Android(?!.*Mobi)/i.test(ua)
    ? 'tablet'
    : /Mobi|iPhone|iPod|Android|Windows Phone/i.test(ua)
      ? 'mobile'
      : 'desktop';

  const browser = /FBAN|FBAV|FB_IAB/.test(ua)
    ? 'Facebook app'
    : /Instagram/.test(ua)
      ? 'Instagram app'
      : /Edg(A|iOS)?\//.test(ua)
        ? 'Edge'
        : /OPR\/|Opera/.test(ua)
          ? 'Opera'
          : /SamsungBrowser/.test(ua)
            ? 'Samsung Internet'
            : /Firefox|FxiOS/.test(ua)
              ? 'Firefox'
              : /Chrome|CriOS/.test(ua)
                ? 'Chrome'
                : /Safari/.test(ua)
                  ? 'Safari'
                  : 'Other';

  const os = /Windows/.test(ua)
    ? 'Windows'
    : /iPhone|iPad|iPod/.test(ua)
      ? 'iOS'
      : /Android/.test(ua)
        ? 'Android'
        : /CrOS/.test(ua)
          ? 'ChromeOS'
          : /Mac OS X|Macintosh/.test(ua)
            ? 'macOS'
            : /Linux/.test(ua)
              ? 'Linux'
              : 'Other';

  return { device, browser, os };
}

// ── Crawlers (AI & search) ──────────────────────────────────────────────────

export const CRAWLER_CATEGORIES = ['AI', 'Search', 'SEO', 'Social', 'Other'] as const;
export type CrawlerCategory = (typeof CRAWLER_CATEGORIES)[number];

/** Known crawlers by user agent. Order matters: more specific tokens come first. */
const CRAWLERS: { test: RegExp; name: string; category: CrawlerCategory }[] = [
  // AI companies: training crawlers, AI search indexes and live fetches for a user's question.
  { test: /OAI-SearchBot/i, name: 'OAI-SearchBot (ChatGPT search)', category: 'AI' },
  { test: /ChatGPT-User/i, name: 'ChatGPT-User', category: 'AI' },
  { test: /GPTBot/i, name: 'GPTBot (OpenAI)', category: 'AI' },
  { test: /Claude-SearchBot/i, name: 'Claude-SearchBot', category: 'AI' },
  { test: /Claude-User/i, name: 'Claude-User', category: 'AI' },
  { test: /ClaudeBot|anthropic-ai|Claude-Web/i, name: 'ClaudeBot (Anthropic)', category: 'AI' },
  { test: /Perplexity-User/i, name: 'Perplexity-User', category: 'AI' },
  { test: /PerplexityBot/i, name: 'PerplexityBot', category: 'AI' },
  { test: /Google-Extended|Google-CloudVertexBot|GoogleAgent/i, name: 'Google AI', category: 'AI' },
  { test: /Applebot-Extended/i, name: 'Applebot-Extended (Apple AI)', category: 'AI' },
  { test: /meta-externalagent|meta-externalfetcher/i, name: 'Meta AI', category: 'AI' },
  { test: /Bytespider/i, name: 'Bytespider (ByteDance)', category: 'AI' },
  { test: /CCBot/i, name: 'CCBot (Common Crawl)', category: 'AI' },
  { test: /Amazonbot/i, name: 'Amazonbot', category: 'AI' },
  { test: /DuckAssistBot/i, name: 'DuckAssistBot', category: 'AI' },
  { test: /MistralAI-User/i, name: 'MistralAI-User', category: 'AI' },
  { test: /cohere-ai|cohere-training/i, name: 'Cohere', category: 'AI' },
  { test: /YouBot/i, name: 'YouBot (You.com)', category: 'AI' },
  {
    test: /AI2Bot|Diffbot|Timpibot|ImagesiftBot|omgili|PanguBot|Kangaroo Bot|iaskspider/i,
    name: 'Other AI crawler',
    category: 'AI',
  },

  // Search engines.
  { test: /Googlebot-Image/i, name: 'Googlebot Image', category: 'Search' },
  { test: /Google-InspectionTool/i, name: 'Google Search Console', category: 'Search' },
  {
    test: /AdsBot-Google|Mediapartners-Google|Storebot-Google|GoogleOther/i,
    name: 'Google (other)',
    category: 'Search',
  },
  { test: /Googlebot/i, name: 'Googlebot', category: 'Search' },
  { test: /bingbot|BingPreview|msnbot|adidxbot/i, name: 'Bingbot', category: 'Search' },
  { test: /Applebot/i, name: 'Applebot', category: 'Search' },
  { test: /DuckDuckBot|DuckDuckGo-Favicons-Bot/i, name: 'DuckDuckBot', category: 'Search' },
  { test: /YandexBot|YandexImages|YandexMobileBot/i, name: 'YandexBot', category: 'Search' },
  { test: /Baiduspider/i, name: 'Baiduspider', category: 'Search' },
  { test: /Slurp/i, name: 'Yahoo Slurp', category: 'Search' },
  { test: /PetalBot/i, name: 'PetalBot (Huawei)', category: 'Search' },
  {
    test: /SeznamBot|Qwantbot|MojeekBot|Sogou|Yeti|coccocbot|Bravebot/i,
    name: 'Other search engine',
    category: 'Search',
  },

  // SEO tools.
  { test: /AhrefsBot|AhrefsSiteAudit/i, name: 'AhrefsBot', category: 'SEO' },
  { test: /SemrushBot|SiteAuditBot|SplitSignalBot/i, name: 'SemrushBot', category: 'SEO' },
  { test: /MJ12bot/i, name: 'Majestic', category: 'SEO' },
  { test: /DotBot|rogerbot/i, name: 'Moz', category: 'SEO' },
  { test: /Screaming Frog/i, name: 'Screaming Frog', category: 'SEO' },
  {
    test: /serpstatbot|DataForSeoBot|BLEXBot|barkrowler|SEOkicks|seznam|linkdexbot|Sitebulb/i,
    name: 'Other SEO tool',
    category: 'SEO',
  },

  // Link previews.
  {
    test: /facebookexternalhit|facebookcatalog|meta-externalads/i,
    name: 'Facebook preview',
    category: 'Social',
  },
  { test: /Twitterbot/i, name: 'X (Twitter) preview', category: 'Social' },
  { test: /LinkedInBot/i, name: 'LinkedIn preview', category: 'Social' },
  { test: /Slackbot|Slack-ImgProxy/i, name: 'Slack preview', category: 'Social' },
  { test: /Discordbot/i, name: 'Discord preview', category: 'Social' },
  { test: /WhatsApp/i, name: 'WhatsApp preview', category: 'Social' },
  { test: /TelegramBot/i, name: 'Telegram preview', category: 'Social' },
  { test: /Pinterestbot|Pinterest\//i, name: 'Pinterest', category: 'Social' },
  { test: /redditbot/i, name: 'Reddit preview', category: 'Social' },
  { test: /SkypeUriPreview|Iframely|Embedly/i, name: 'Other link preview', category: 'Social' },

  // Automation that does not name itself.
  {
    test: /HeadlessChrome|PhantomJS|Puppeteer|Playwright|Selenium/i,
    name: 'Headless browser',
    category: 'Other',
  },
];

/** Generic automation that is not a named crawler (monitors, scripts, scrapers). */
const GENERIC_CRAWLER =
  /bot\b|bot\/|crawl|spider|scrape|python|curl\/|wget|httpclient|okhttp|go-http|java\/|axios|node-fetch|headless/i;

export function identifyCrawler(ua: string): { name: string; category: CrawlerCategory } | null {
  const known = CRAWLERS.find((c) => c.test.test(ua));
  if (known) return { name: known.name, category: known.category };
  if (GENERIC_CRAWLER.test(ua)) {
    const token = /([A-Za-z][\w.-]*(?:bot|crawler|spider))/i.exec(ua)?.[1];
    return { name: token ?? (ua.split(/[\s/;(]/)[0] || 'Unknown').slice(0, 60), category: 'Other' };
  }
  return null;
}

// ── Cloudflare headers ──────────────────────────────────────────────────────

/** Node decodes header bytes as latin1; Cloudflare sends UTF-8 city names ("BogotÃ¡" → "Bogotá"). */
export function fixHeaderText(value: string | undefined) {
  if (!value) return '';
  const decoded = Buffer.from(value, 'latin1').toString('utf8');
  return (decoded.includes('�') ? value : decoded).trim().slice(0, 100);
}

/** CF-IPCountry: two letters, "XX" when unknown, "T1" for Tor. */
export function normalizeCountry(value: string | undefined) {
  const v = (value ?? '').trim().toUpperCase();
  return /^[A-Z][A-Z0-9]$/.test(v) && v !== 'XX' ? v : '';
}
