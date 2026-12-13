import type { BusinessProfile } from './domain.js';
import { lineMentionsBusiness } from './mentions.js';

/**
 * Finds the business in numbered / bulleted recommendation lists of an answer. Returns null whenever the position
 * would be a guess: not in a list header, in several items or lists, a numbered list that does not start at 1 or has
 * gaps, a one-item list, or business only named in an item's description lines.
 */

export interface ListItem {
  /** Printed number for numbered items, otherwise null. */
  number: number | null;
  indent: number;
  header: string;
  body: string;
  line: number;
}

export interface ListGroup {
  type: 'numbered' | 'bulleted';
  items: ListItem[];
}

export interface RankDetail {
  position: number | null;
  listType: 'numbered' | 'bulleted' | null;
  listSize: number | null;
  reason: 'ok' | 'not-in-list' | 'ambiguous' | 'no-lists';
}

const NUMBERED = /^(\s*)(?:#{1,6}\s*)?(?:\*\*|__)?(\d{1,3})[.)]\s+(.*)$/;
const BULLETED = /^(\s*)[-*•–]\s+(.*)$/;
const HEADING = /^\s*#{1,6}\s+\S/;

const parseItem = (rawLine: string, line: number): ListItem | null => {
  const text = rawLine.replace(/\t/g, '    ');
  const numbered = NUMBERED.exec(text);
  if (numbered) {
    return {
      number: Number(numbered[2]),
      indent: (numbered[1] ?? '').length,
      header: numbered[3] ?? '',
      body: '',
      line,
    };
  }
  const bulleted = BULLETED.exec(text);
  if (bulleted && !/^\s*[*-]{2,}\s*$/.test(text)) {
    return { number: null, indent: (bulleted[1] ?? '').length, header: bulleted[2] ?? '', body: '', line };
  }
  return null;
};

/** Groups the top-level list items of `text` (nested items fold into their parent's body). */
export const parseLists = (text: string): ListGroup[] => {
  const lines = text.split(/\r?\n/);
  const items: ListItem[] = [];
  const headingLines: number[] = [];
  lines.forEach((raw, index) => {
    if (HEADING.test(raw) && !NUMBERED.test(raw)) headingLines.push(index);
    const item = parseItem(raw, index);
    if (item) items.push(item);
    else if (items.length > 0 && raw.trim() !== '') {
      const last = items[items.length - 1];
      if (last) last.body += ` ${raw.trim()}`;
    }
  });
  if (items.length === 0) return [];

  const minIndent = Math.min(...items.map((i) => i.indent));
  const top: ListItem[] = [];
  for (const item of items) {
    if (item.indent <= minIndent) top.push(item);
    else {
      const parent = top[top.length - 1];
      if (parent) parent.body += ` ${item.header} ${item.body}`;
    }
  }

  const groups: ListGroup[] = [];
  let current: ListGroup | null = null;
  let previous: ListItem | null = null;
  for (const item of top) {
    const type = item.number === null ? 'bulleted' : 'numbered';
    const prev: ListItem | null = previous;
    const brokenByHeading = prev !== null && headingLines.some((h) => h > prev.line && h < item.line);
    const restarted =
      type === 'numbered' && prev?.number != null && item.number !== null && item.number <= prev.number;
    if (!current || current.type !== type || brokenByHeading || restarted) {
      current = { type, items: [] };
      groups.push(current);
    }
    current.items.push(item);
    previous = item;
  }
  return groups.filter((g) => g.items.length >= 2);
};

const isSequential = (group: ListGroup): boolean =>
  group.type === 'bulleted' || group.items.every((item, index) => item.number === index + 1);

export const extractRankDetail = (text: string, profile: BusinessProfile): RankDetail => {
  const groups = parseLists(text);
  if (groups.length === 0) return { position: null, listType: null, listSize: null, reason: 'no-lists' };

  const hits: { group: ListGroup; index: number }[] = [];
  for (const group of groups) {
    group.items.forEach((item, index) => {
      if (lineMentionsBusiness(item.header, profile)) hits.push({ group, index });
    });
  }
  const [hit, ...rest] = hits;
  if (!hit) return { position: null, listType: null, listSize: null, reason: 'not-in-list' };
  const sameTypeLists = groups.filter((g) => g.type === hit.group.type).length;
  if (rest.length > 0 || sameTypeLists > 1 || !isSequential(hit.group)) {
    return {
      position: null,
      listType: hit.group.type,
      listSize: hit.group.items.length,
      reason: 'ambiguous',
    };
  }
  return {
    position: hit.index + 1,
    listType: hit.group.type,
    listSize: hit.group.items.length,
    reason: 'ok',
  };
};

export const extractRank = (text: string, profile: BusinessProfile): number | null =>
  extractRankDetail(text, profile).position;
