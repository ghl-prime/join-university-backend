/**
 * Helpers for `extract-seed-data.mjs`: turn a live WordPress/Elementor course page into the frontend's `CourseTab[]`
 * structure (heading / text / accordion / chip blocks), quick-facts rows and a duration, and guess a subject category.
 * `htmlparser2`/`domhandler` are already installed as dependencies of `sanitize-html`.
 */
import { isTag } from 'domhandler';
import { DomUtils, parseDocument } from 'htmlparser2';

const { getAttributeValue, getChildren, getName, getText, findAll, findOne } = DomUtils;

const LIVE_HOSTS = /^https?:\/\/(?:www\.)?londonlanguageclub\.co\.uk/i;

const hasClass = (node, name) =>
  isTag(node) && (getAttributeValue(node, 'class') ?? '').split(/\s+/).includes(name);
const tagName = (node) => (isTag(node) ? getName(node) : '');

const clean = (value) =>
  String(value ?? '')
    .replace(/[\u200B-\u200D\u2060\uFEFF]/g, '')
    .replace(/\u00A0/g, ' ')
    .replace(/[ \t]+/g, ' ')
    .trim();

/** Live site links -> the new site's routes. */
const LIVE_PATHS = {
  '/about/': '/about-us',
  '/medical-foundation-programme/': '/medical-foundation',
};
const toHref = (href) => {
  if (!href) return '';
  if (LIVE_HOSTS.test(href)) {
    const url = new URL(href);
    const mapped = LIVE_PATHS[url.pathname];
    if (mapped) return mapped;
    if (url.pathname === '/' || url.pathname === '') return '/';
    if (url.pathname.startsWith('/course/')) return url.pathname.replace(/\/$/, '');
    return url.pathname.replace(/\/$/, '') + url.search;
  }
  return href.trim();
};

/** Inline markup of a node: **bold**, [links](href), line breaks. */
function inline(node) {
  if (node.type === 'text') return node.data;
  if (!isTag(node)) return '';
  const name = getName(node);
  if (name === 'br') return '\n';
  const inner = getChildren(node).map(inline).join('');
  if (name === 'strong' || name === 'b') {
    const text = inner.trim();
    return text ? ` **${text}** ` : '';
  }
  if (name === 'a') {
    const href = toHref(getAttributeValue(node, 'href'));
    const text = inner.trim();
    if (!text) return '';
    return href && !href.startsWith('mailto:') && !href.startsWith('tel:') ? `[${text}](${href})` : text;
  }
  return inner;
}

const tidy = (text) =>
  clean(text)
    .replace(/ ?\n ?/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/\*\* +\*\*/g, ' ')
    .replace(/ +([,.;:!?)])/g, '$1')
    .replace(/ {2,}/g, ' ')
    .replace(/\*\*([^*]+?) +\*\*/g, '**$1** ')
    .replace(/\*\* ([^*]+?)\*\*/g, ' **$1**')
    .replace(/^ +| +$/gm, '')
    .trim();

/** Table rows as [label, value] pairs (header row dropped). */
function tableRows(table) {
  const rows = findAll((el) => getName(el) === 'tr', [table]).map((tr) =>
    getChildren(tr)
      .filter((c) => ['td', 'th'].includes(tagName(c)))
      .map((cell) => tidy(getChildren(cell).map(inline).join(' ')).replace(/\*\*/g, '')),
  );
  const pairs = rows.filter((r) => r.length >= 2 && (r[0] || r[1])).map(([a, b]) => [a ?? '', b ?? '']);
  if (
    pairs.length &&
    /^information|^details|^item$/i.test(pairs[0][0]) &&
    /^details|^value|^information$/i.test(pairs[0][1])
  ) {
    pairs.shift();
  }
  return pairs;
}

/** A text-editor widget -> { markup, facts } (markup in the frontend's tiny syntax). */
function textEditor(widget) {
  const parts = [];
  const facts = [];
  const visit = (node) => {
    if (node.type === 'text') {
      const t = clean(node.data);
      if (t) parts.push(t);
      return;
    }
    if (!isTag(node)) return;
    const name = getName(node);
    if (name === 'table') {
      const rows = tableRows(node);
      facts.push(...rows.map(([label, value]) => ({ label, value })));
      const lines = rows.map(([label, value]) => `- **${label}:** ${value}`);
      if (lines.length) parts.push(lines.join('\n'));
    } else if (name === 'ul' || name === 'ol') {
      const bullet = name === 'ul' ? '- ' : '+ ';
      const lines = getChildren(node)
        .filter((c) => tagName(c) === 'li')
        .map((li) => tidy(getChildren(li).map(inline).join('')).replace(/\n+/g, ' '))
        .filter(Boolean)
        .map((t) => bullet + t);
      if (lines.length) parts.push(lines.join('\n'));
    } else if (/^h[1-6]$/.test(name)) {
      const t = tidy(getChildren(node).map(inline).join(''));
      if (t) parts.push(`### ${t.replace(/\*\*/g, '')}`);
    } else if (name === 'p' || name === 'div') {
      const hasBlock = getChildren(node).some((c) => ['ul', 'ol', 'table', 'p', 'div'].includes(tagName(c)));
      if (hasBlock) getChildren(node).forEach(visit);
      else {
        const t = tidy(getChildren(node).map(inline).join(''));
        if (t) parts.push(t);
      }
    } else {
      const t = tidy(inline(node));
      if (t) parts.push(t);
    }
  };
  getChildren(widget).forEach(visit);
  return { markup: parts.join('\n\n').trim(), facts };
}

const widgetsOf = (root, cls) => findAll((el) => hasClass(el, cls), getChildren(root));

/** One tab container -> sections of blocks (chips go to their own section, like the live icon-list boxes). */
function tabSections(container, allFacts) {
  const sections = [[]];
  const push = (block) => sections.at(-1).push(block);
  const walk = (node) => {
    if (!isTag(node)) return;
    if (hasClass(node, 'elementor-widget-heading')) {
      const text = tidy(getText(node)).replace(/\*\*/g, '');
      // A few live pages put a whole paragraph (or table) in a heading widget: keep it as text.
      if (text)
        push(
          text.length > 200 || text.includes('\n')
            ? { type: 'text', content: text }
            : { type: 'heading', text },
        );
      return;
    }
    if (hasClass(node, 'elementor-widget-text-editor')) {
      const { markup, facts } = textEditor(node);
      allFacts.push(...facts);
      if (markup) push({ type: 'text', content: markup });
      return;
    }
    if (hasClass(node, 'elementor-widget-n-accordion') || hasClass(node, 'elementor-widget-accordion')) {
      const items = findAll(
        (el) => getName(el) === 'details' || hasClass(el, 'elementor-accordion-item'),
        getChildren(node),
      );
      for (const item of items) {
        const title = tidy(
          getText(
            findOne(
              (el) =>
                hasClass(el, 'e-n-accordion-item-title-text') || hasClass(el, 'elementor-accordion-title'),
              getChildren(item),
            ) ?? { type: 'text', data: '' },
          ),
        );
        const content = widgetsOf(item, 'elementor-widget-text-editor')
          .map((w) => {
            const t = textEditor(w);
            allFacts.push(...t.facts);
            return t.markup;
          })
          .filter(Boolean)
          .join('\n\n');
        if (title) push({ type: 'accordion', title, content });
      }
      return;
    }
    if (hasClass(node, 'elementor-widget-icon-list')) {
      const items = findAll((el) => getName(el) === 'li', getChildren(node)).map((li) => tidy(getText(li)));
      const chips = items.filter(Boolean).map((text) => ({ type: 'chip', text }));
      if (chips.length) {
        const last = sections.at(-1);
        if (last.length && last.at(-1).type !== 'chip') sections.push([]);
        sections.at(-1).push(...chips);
      }
      return;
    }
    if (hasClass(node, 'elementor-widget-button') || hasClass(node, 'elementor-widget-image')) return;
    getChildren(node).forEach(walk);
  };
  getChildren(container).forEach(walk);
  return sections.filter((s) => s.length);
}

/**
 * Parses the course body (HTML between the page title and the footer).
 * @returns {{ tabs: Array<{label: string, sections: unknown[][]}>, facts: Array<{label: string, value: string}> }}
 */
export function parseCourseBody(html) {
  const doc = parseDocument(html);
  const heading = findOne((el) => hasClass(el, 'e-n-tabs-heading'), doc.children);
  const content = findOne((el) => hasClass(el, 'e-n-tabs-content'), doc.children);
  const facts = [];
  if (!heading || !content) return { tabs: [], facts };
  const labels = findAll((el) => hasClass(el, 'e-n-tab-title-text'), getChildren(heading)).map((el) =>
    tidy(getText(el)),
  );
  const containers = getChildren(content).filter(isTag);
  const tabs = [];
  labels.forEach((label, index) => {
    const container = containers[index];
    if (!container || !label) return;
    const tabFacts = [];
    const sections = tabSections(container, tabFacts);
    if (/quick facts|facts/i.test(label)) facts.push(...tabFacts);
    if (sections.length) tabs.push({ label, sections });
  });
  return { tabs, facts: dedupeFacts(facts) };
}

const dedupeFacts = (facts) => {
  const seen = new Set();
  return facts.filter((f) => {
    if (!f.label || seen.has(f.label)) return false;
    seen.add(f.label);
    return true;
  });
};

/** Duration from the facts table or a "Duration: ..." line in the Quick facts tab. */
export function durationOf(tabs, facts) {
  const fact = facts.find((f) => /^duration$/i.test(f.label));
  if (fact?.value && fact.value.length <= 120) return fact.value;
  for (const tab of tabs) {
    if (!/quick facts/i.test(tab.label)) continue;
    for (const section of tab.sections) {
      for (const block of section) {
        if (block.type !== 'text') continue;
        const match = /duration:?\*{0,2}:?\s*\**\s*([^\n]+)/i.exec(block.content);
        const value = match?.[1]?.replace(/\*\*/g, '').trim();
        if (value && value.length <= 120) return value;
      }
    }
  }
  return undefined;
}

/** First meaningful paragraph of the About tab (card summary). */
export function summaryOf(tabs, max = 400) {
  const about = tabs.find((t) => /about/i.test(t.label)) ?? tabs[0];
  const blocks = about?.sections.flat().filter((b) => b.type === 'text') ?? [];
  const text =
    blocks.find((b) => !b.content.startsWith('-') && !b.content.startsWith('+'))?.content ??
    blocks[0]?.content.split('\n')[0]?.replace(/^[-+] /, '');
  if (!text) return undefined;
  const plain = text
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/\*\*/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (plain.length <= max) return plain;
  const cut = plain.slice(0, max - 1);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(' '), max - 40)).trim()}…`;
}

// ------------------------------------------------------------------------------------- titles & categories

const ACRONYMS = new Set([
  'BA',
  'BSC',
  'MSC',
  'MA',
  'LLB',
  'LLM',
  'MBA',
  'EMBA',
  'MPH',
  'HND',
  'HNC',
  'FDA',
  'FDSC',
  'CMI',
  'APM',
  'AI',
  'HRM',
  'ESG',
  'SQE1',
  'SQE2',
  'UK',
  'BPC',
  'LPC',
  'PG',
  'MMUS',
  'BMUS',
  'BENG',
  'DIPHE',
  'CERTHE',
  'HONS',
]);
const ACRONYM_FIX = {
  BSC: 'BSc',
  MSC: 'MSc',
  MMUS: 'MMus',
  BMUS: 'BMus',
  BENG: 'BEng',
  FDA: 'FdA',
  FDSC: 'FdSc',
  DIPHE: 'DipHE',
  CERTHE: 'CertHE',
  HONS: 'Hons',
};

/** Fixes ALL-CAPS words in live course titles ("BSC (HONS) ... LAW" -> "BSc (Hons) ... Law"). */
export function niceTitle(title) {
  const base = clean(title).replace(/\s+/g, ' ');
  return base
    .split(' ')
    .map((word) => {
      const match = /^([^A-Za-z0-9]*)([A-Za-z0-9]+)(.*)$/.exec(word);
      if (!match) return word;
      const [, lead, core, tail] = match;
      if (core !== core.toUpperCase() || !/[A-Z]/.test(core)) return word;
      const upper = core.toUpperCase();
      if (ACRONYM_FIX[upper]) return `${lead}${ACRONYM_FIX[upper]}${tail}`;
      if (ACRONYMS.has(upper) || core.length <= 2) return word;
      return `${lead}${core[0]}${core.slice(1).toLowerCase()}${tail}`;
    })
    .join(' ')
    .replace(/\(\s*Top-up\s*\)/i, '(Top-Up)');
}

/** Subject category (one of the frontend's `CourseCategory` names) for a live course that has no curated entry. */
export function guessCategory(title, tags = []) {
  const t = title.toLowerCase();
  if (/^(foundation courses|degrees with a foundation year)$/.test(t)) return 'Foundation & Pathways';
  if (/\bmusic\b|\bmmus\b|\bbmus\b|composition/.test(t)) return 'Music and Performing Arts';
  if (/fashion|graphic design|games art|design management|games design/.test(t)) {
    return /games design/.test(t) ? 'Computing & Technology' : 'Fashion & Creative Arts';
  }
  if (/hospitality|tourism|events?\b/.test(t)) return 'Hospitality & Tourism';
  if (/construction/.test(t)) return 'Construction & Built Environment';
  if (/psycholog|counselling|mental health/.test(t)) return 'Psychology';
  if (
    /\bllb\b|\bllm\b|\blaw\b|legal|bar practice|crimin|policing|forensic|cybercrime|violent crime/.test(t)
  ) {
    return 'Law';
  }
  if (/health|nursing|social care|wellbeing|well-being|care management|\bmph\b/.test(t))
    return 'Health & Social Care';
  if (
    /comput|cyber|software|data science|digital technolog|electrical|\bbeng\b|artificial intelligence|\bai\b/.test(
      t,
    )
  ) {
    return /executive mba|\bmba\b/.test(t) ? 'Business & Management' : 'Computing & Technology';
  }
  if (tags.includes('Foundation') && /^foundation/.test(t)) return 'Foundation & Pathways';
  return 'Business & Management';
}

/**
 * Study level from the title, falling back to the live course tag. (The live tags are unreliable: many LLM/MSc courses
 * carry the "Undergraduate" tag.)
 */
export function inferLevel(title, tagLevel) {
  const t = title.toLowerCase();
  if (/degree apprenticeship/.test(t)) return 'Degree Apprenticeship';
  if (/\b(certhe|diphe)\b/.test(t)) return 'CertHE/DipHE';
  if (/\bhn[cd]\b/.test(t)) return 'HNC/HND';
  if (/\(fd[as]c?\)|foundation degree|\bfd[as]c?\b/.test(t)) return 'FdA/FdSc';
  if (/^(foundation courses|degrees with a foundation year)$/.test(t)) return 'Foundation';
  if (
    /^(msc|ma|mba|llm|mmus|executive mba|master|pg|postgraduate)\b/.test(t) ||
    /\b(msc|llm|mba|mph)\b|bar practice|legal practice course/.test(t)
  ) {
    return 'Postgraduate';
  }
  if (/\b(bsc|ba|beng|llb|bmus)\b/.test(t)) return 'Undergraduate';
  return tagLevel ?? 'Undergraduate';
}
