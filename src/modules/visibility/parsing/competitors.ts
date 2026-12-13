import type { Competitor } from '../visibility.types.js';
import {
  type BusinessProfile,
  isNeutralHost,
  isSameSite,
  normaliseUrl,
  registrableDomain,
} from './domain.js';
import { lineMentionsBusiness } from './mentions.js';
import { parseLists } from './rank.js';
import { stripMarkdown } from './text.js';

const MAX_NAME_WORDS = 8;

/** Competitor domains behind citation/result URLs (business and neutral hosts excluded), grouped by registrable domain. */
export const competitorsFromUrls = (urls: readonly string[], profile: BusinessProfile): Competitor[] => {
  const seen = new Map<string, Competitor>();
  for (const url of urls) {
    const parsed = normaliseUrl(url);
    if (!parsed || isSameSite(parsed.host, profile.domain) || isNeutralHost(parsed.host)) continue;
    const domain = registrableDomain(parsed.host);
    if (domain && !seen.has(domain)) seen.set(domain, { name: domain, domain });
  }
  return [...seen.values()];
};

/** Entity names from the header line of list items ("1. **Study Group** - description"), business excluded. */
export const competitorsFromLists = (text: string, profile: BusinessProfile): Competitor[] => {
  const seen = new Map<string, Competitor>();
  for (const group of parseLists(text)) {
    for (const item of group.items) {
      if (lineMentionsBusiness(item.header, profile)) continue;
      const name = stripMarkdown(item.header)
        .split(/\s[-–—]\s|:|\s\(/)[0]
        ?.trim()
        .replace(/[.,;]+$/, '');
      if (!name || name.length > 80 || name.split(/\s+/).length > MAX_NAME_WORDS) continue;
      if (!/[A-Za-z]/.test(name)) continue;
      const key = name.toLowerCase();
      if (!seen.has(key)) seen.set(key, { name, domain: null });
    }
  }
  return [...seen.values()];
};

export const mergeCompetitors = (...lists: Competitor[][]): Competitor[] => {
  const seen = new Map<string, Competitor>();
  for (const list of lists) {
    for (const competitor of list) {
      const key = (competitor.domain ?? competitor.name).toLowerCase();
      if (!seen.has(key)) seen.set(key, competitor);
    }
  }
  return [...seen.values()];
};
