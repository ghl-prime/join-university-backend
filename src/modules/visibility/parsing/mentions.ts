import { type BusinessProfile, isSameSite, normaliseUrl } from './domain.js';
import { escapeRegExp, foldDiacritics } from './text.js';

export type MatchKind = 'name' | 'domain' | 'citation';

export interface MentionResult {
  mentioned: boolean;
  matchedBy: MatchKind[];
}

const LETTER_OR_DIGIT = String.raw`\p{L}\p{N}`;

/** Aliases of up to 4 characters ("LLC") are matched case-sensitively and are not company suffixes ("Acme LLC"). */
const isShortAlias = (name: string): boolean => name.length <= 4;

const namePattern = (name: string, flags: string): RegExp => {
  const body = foldDiacritics(name)
    .trim()
    .split(/[\s-]+/)
    .map(escapeRegExp)
    .join(String.raw`[\s-]+`);
  return new RegExp(`(?<![${LETTER_OR_DIGIT}])${body}(?![${LETTER_OR_DIGIT}])`, flags);
};

/** True when `text` contains the alias as the business, not as someone else's "<Capitalised Word> LLC". */
const hasNameMention = (text: string, name: string): boolean => {
  const folded = foldDiacritics(text);
  if (!isShortAlias(name)) return namePattern(name, 'iu').test(folded);
  for (const match of folded.matchAll(namePattern(name, 'gu'))) {
    const before = folded.slice(Math.max(0, match.index - 40), match.index);
    const after = folded.slice(match.index + match[0].length, match.index + match[0].length + 3);
    // "Acme Education LLC" / "Foo Visa Services, LLC.": a company suffix, not our alias.
    if (/[A-Z][\w&'.-]*\s+$/.test(before)) continue;
    if (/[A-Z][\w&'.-]*,\s*$/.test(before) && /^\s*(?:[.,;:)]|$)/.test(after)) continue;
    return true;
  }
  return false;
};

export const hasDomainMention = (text: string, domain: string): boolean =>
  new RegExp(`(?<![\\w.-])(?:[a-z0-9-]+\\.)*${escapeRegExp(domain)}(?![\\w-])`, 'i').test(text);

export const hasCitationToBusiness = (citations: readonly string[], profile: BusinessProfile): boolean =>
  citations.some((citation) => {
    const parsed = normaliseUrl(citation);
    return parsed !== null && isSameSite(parsed.host, profile.domain);
  });

/**
 * Whether the business shows up in an answer: by name, by domain in the text, or (when `citationCounts`) by a
 * citation URL pointing at the business domain or one of its subdomains.
 */
export const detectMention = (
  text: string,
  citations: readonly string[],
  profile: BusinessProfile,
  options: { citationCounts?: boolean } = {},
): MentionResult => {
  const matchedBy: MatchKind[] = [];
  if (profile.names.some((name) => hasNameMention(text, name))) matchedBy.push('name');
  if (hasDomainMention(text, profile.domain)) matchedBy.push('domain');
  if ((options.citationCounts ?? true) && hasCitationToBusiness(citations, profile))
    matchedBy.push('citation');
  return { mentioned: matchedBy.length > 0, matchedBy };
};

/** True when a single line of text names the business (used by list-rank extraction). */
export const lineMentionsBusiness = (line: string, profile: BusinessProfile): boolean =>
  detectMention(line, [], profile).mentioned;
