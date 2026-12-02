#!/usr/bin/env node
/**
 * Regenerates `seed/data/*.json` from
 *   1. the Join University Next.js frontend's typed content (`../frontend-joinuniversity/src/content/*.ts`,
 *      `src/lib/site-config.ts`) — the canonical copy of the marketing pages, bundled with esbuild and evaluated
 *      (read-only, nothing in the frontend is touched);
 *   2. the live WordPress site (https://joinuniversity.org.uk) for what the frontend does not hold, or holds only as a
 *      snapshot of the sister site: full blog posts (body, tags, dates, <title>/<meta description>), the course
 *      catalogue (REST `course` post type + `course-tag` taxonomy, `/courses/` page order) and every live
 *      `/course/<slug>/` page (detail tabs, duration, <title>/<meta description>).
 *
 * Usage:
 *   node scripts/extract-seed-data.mjs                 # frontend + live site (live responses cached in the OS temp dir)
 *   node scripts/extract-seed-data.mjs --offline       # only use the cache (fails for live data that is not cached)
 *   node scripts/extract-seed-data.mjs --frontend=PATH # frontend folder (default ../frontend-joinuniversity)
 *
 * Images/videos are never downloaded: media fields point at the frontend's existing public paths (`/images/...`,
 * `/videos/...`, checked to exist). Blog posts that have no local image keep their live WordPress image URL.
 */
import { build } from 'esbuild';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const backendRoot = path.resolve(here, '..');
const args = new Map(
  process.argv.slice(2).map((arg) => {
    const [key, value] = arg.replace(/^--/, '').split('=');
    return [key, value ?? 'true'];
  }),
);
const frontendRoot = path.resolve(backendRoot, args.get('frontend') ?? '../frontend-joinuniversity');
const offline = args.has('offline');
const outDir = path.join(backendRoot, 'seed', 'data');
const cacheDir = path.join(tmpdir(), 'ju-seed-cache');
mkdirSync(cacheDir, { recursive: true });
mkdirSync(outDir, { recursive: true });

const LIVE = 'https://joinuniversity.org.uk';
const USER_AGENT = 'Mozilla/5.0 (compatible; LLC-site-asset-import/1.0)';
const SITE_NAME = 'Join University';
const DEFAULT_AUTHOR = 'Join University Team';

// ---------------------------------------------------------------------------------------------- helpers

const cachePath = (url) => path.join(cacheDir, `${createHash('sha1').update(url).digest('hex')}.cache`);

async function fetchText(url) {
  const file = cachePath(url);
  if (existsSync(file)) return readFileSync(file, 'utf8');
  if (offline) throw new Error(`Not cached (offline mode): ${url}`);
  const response = await fetch(url, {
    headers: { 'User-Agent': USER_AGENT },
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) throw new Error(`${response.status} for ${url}`);
  const text = await response.text();
  writeFileSync(file, text);
  return text;
}

const fetchJson = async (url) => JSON.parse(await fetchText(url));

/** Every page of a WP REST collection. */
async function fetchAllPages(baseUrl) {
  const all = [];
  for (let page = 1; page <= 20; page += 1) {
    const batch = await fetchJson(
      `${baseUrl}${baseUrl.includes('?') ? '&' : '?'}per_page=100&page=${page}`,
    ).catch((error) => {
      if (page > 1 && /400/.test(String(error))) return [];
      throw error;
    });
    all.push(...batch);
    if (batch.length < 100) break;
  }
  return all;
}

/** Runs `fn` over `items` with limited concurrency (polite to the live server). */
async function mapLimit(items, limit, fn) {
  const results = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await fn(items[index], index);
    }
  });
  await Promise.all(workers);
  return results;
}

const ENTITIES = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  hellip: '…',
  ndash: '–',
  mdash: '—',
  rsquo: '’',
  lsquo: '‘',
  rdquo: '”',
  ldquo: '“',
};
function decodeEntities(value) {
  return String(value ?? '')
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, code) => String.fromCodePoint(parseInt(code, 16)))
    .replace(/&([a-z]+);/gi, (match, name) => ENTITIES[name.toLowerCase()] ?? match);
}
const stripTags = (html) =>
  decodeEntities(String(html ?? '').replace(/<[^>]*>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();
/** Decoded single-line text; drops zero-width characters some live titles carry. */
const cleanText = (value) =>
  decodeEntities(value)
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

/** <title>, meta description, canonical, og:image and robots from a page's <head>. */
function parseHead(html) {
  const head = html.split(/<\/head>/i)[0] ?? '';
  const meta = (attr, name) => {
    const re = new RegExp(`<meta[^>]+${attr}=["']${name}["'][^>]*>`, 'i');
    const tag = head.match(re)?.[0];
    const content = tag?.match(/content=["']([^"']*)["']/i)?.[1];
    return content ? decodeEntities(content).trim() : undefined;
  };
  const title = head.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1];
  const canonical = head
    .match(/<link[^>]+rel=["']canonical["'][^>]*>/i)?.[0]
    ?.match(/href=["']([^"']+)["']/i)?.[1];
  return {
    title: title ? cleanText(title) : undefined,
    description: meta('name', 'description'),
    ogImage: meta('property', 'og:image'),
    robots: meta('name', 'robots'),
    canonical,
  };
}

const writeJson = (name, data) => {
  writeFileSync(path.join(outDir, name), `${JSON.stringify(data, null, 2)}\n`);
  console.log(`  ${name.padEnd(28)} ${Array.isArray(data) ? data.length : 1} record(s)`);
};

/** Drops `undefined` and turns frozen/readonly structures into plain JSON. */
const plain = (value) => JSON.parse(JSON.stringify(value));

const clamp = (text, max) => {
  const value = String(text ?? '').trim();
  if (value.length <= max) return value;
  const cut = value.slice(0, max - 1);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(' '), max - 30)).trim()}…`;
};

const slugify = (value) =>
  String(value)
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

// ------------------------------------------------------------------------- minimal HTML tree (no dependency)

const VOID = new Set([
  'area',
  'base',
  'br',
  'col',
  'embed',
  'hr',
  'img',
  'input',
  'link',
  'meta',
  'source',
  'track',
  'wbr',
]);

/** Parses an HTML fragment into `{ tag, attrs, children }` / `{ text }` nodes. Tolerant, not spec-complete. */
function parseHtml(html) {
  const cleaned = html
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(script|style|svg|noscript|template)\b[\s\S]*?<\/\1>/gi, '');
  const root = { tag: '#root', attrs: '', children: [] };
  const stack = [root];
  const re = /<\/([a-zA-Z][\w-]*)\s*>|<([a-zA-Z][\w-]*)((?:[^>"']|"[^"]*"|'[^']*')*)>|([^<]+)|</g;
  let m;
  while ((m = re.exec(cleaned))) {
    const top = stack[stack.length - 1];
    if (m[1]) {
      const tag = m[1].toLowerCase();
      const at = stack.map((n) => n.tag).lastIndexOf(tag);
      if (at > 0) stack.length = at;
    } else if (m[2]) {
      const node = { tag: m[2].toLowerCase(), attrs: m[3] ?? '', children: [] };
      top.children.push(node);
      if (!VOID.has(node.tag) && !/\/\s*$/.test(node.attrs)) stack.push(node);
    } else {
      top.children.push({ text: m[4] ?? '<' });
    }
  }
  return root;
}

const attr = (node, name) => {
  const match = node.attrs?.match(new RegExp(`(?:^|\\s)${name}=(?:"([^"]*)"|'([^']*)')`, 'i'));
  return match ? decodeEntities(match[1] ?? match[2] ?? '') : undefined;
};
const hasClass = (node, cls) => (attr(node, 'class') ?? '').split(/\s+/).includes(cls);
const elements = (node) => (node.children ?? []).filter((c) => c.tag);
function findAll(node, predicate, out = []) {
  for (const child of elements(node)) {
    if (predicate(child)) out.push(child);
    findAll(child, predicate, out);
  }
  return out;
}
const findFirst = (node, predicate) => findAll(node, predicate)[0];
const textOf = (node) =>
  node.text !== undefined ? decodeEntities(node.text) : (node.children ?? []).map(textOf).join('');

/** Inline HTML → the frontend's tiny markup (`**bold**`, `[text](href)`, `\n` line breaks). */
function inlineMarkup(node) {
  if (node.text !== undefined) return decodeEntities(node.text).replace(/\s+/g, ' ');
  const inner = () => (node.children ?? []).map(inlineMarkup).join('');
  switch (node.tag) {
    case 'br':
      return '\n';
    case 'strong':
    case 'b': {
      const value = inner();
      return value.trim() ? `**${value.trim()}**${/\s$/.test(value) ? ' ' : ''}` : value;
    }
    case 'a': {
      const value = inner().trim();
      const target = attr(node, 'href');
      return target && value && !target.startsWith('#') ? `[${value}](${target})` : value;
    }
    case 'img':
      return '';
    default:
      return inner();
  }
}
const tidyLines = (value) =>
  value
    .split('\n')
    .map((line) => line.replace(/[ \t\u00a0]+/g, ' ').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/\*\*\*\*/g, '')
    .trim();

/** Block-level HTML → markup: paragraphs separated by blank lines, `- ` / `+ ` lists, `### ` sub-headings. */
function blockMarkup(node) {
  const parts = [];
  let inline = '';
  const flush = () => {
    if (inline.trim()) parts.push(tidyLines(inline));
    inline = '';
  };
  for (const child of node.children ?? []) {
    const tag = child.tag;
    if (tag === 'p' || tag === 'div' || tag === 'blockquote' || tag === 'section') {
      flush();
      const value = elements(child).some((c) => /^(p|ul|ol|div|h[1-6])$/.test(c.tag))
        ? blockMarkup(child)
        : tidyLines(inlineMarkup(child));
      if (value) parts.push(value);
    } else if (tag === 'ul' || tag === 'ol') {
      flush();
      const marker = tag === 'ol' ? '+ ' : '- ';
      const items = elements(child)
        .filter((li) => li.tag === 'li')
        .map((li) => `${marker}${tidyLines(inlineMarkup(li)).replace(/\n+/g, ' ')}`)
        .filter((line) => line.trim() !== marker.trim());
      if (items.length) parts.push(items.join('\n'));
    } else if (tag === 'table') {
      // Tables (fee grids) have no markup equivalent: one line per row, cells separated by " · ".
      flush();
      const rows = findAll(child, (n) => n.tag === 'tr')
        .map((tr) =>
          elements(tr)
            .filter((cell) => cell.tag === 'td' || cell.tag === 'th')
            .map((cell) => tidyLines(inlineMarkup(cell)).replace(/\n+/g, ' '))
            .filter(Boolean)
            .join(' · '),
        )
        .filter(Boolean);
      if (rows.length) parts.push(rows.join('\n'));
    } else if (/^h[1-6]$/.test(tag ?? '')) {
      flush();
      const value = tidyLines(inlineMarkup(child)).replace(/\n+/g, ' ');
      if (value) parts.push(`### ${value}`);
    } else {
      inline += inlineMarkup(child);
    }
  }
  flush();
  return parts.filter(Boolean).join('\n\n');
}

// ------------------------------------------------------------------------------ live course page → tabs

const isContainer = (node) => hasClass(node, 'e-con');
const widgetType = (node) => attr(node, 'data-widget_type');
const unknownWidgets = new Map();

/** One Elementor widget → course blocks (`heading`, `text`, `accordion`, `chip`). */
function widgetBlocks(node) {
  const type = widgetType(node) ?? '';
  if (type.startsWith('heading.')) {
    const text = cleanText(textOf(node));
    return text ? [{ type: 'heading', text }] : [];
  }
  if (type.startsWith('text-editor.') || type.startsWith('html.')) {
    const content = blockMarkup(node);
    return content ? [{ type: 'text', content }] : [];
  }
  if (type.startsWith('icon-list.')) {
    return findAll(node, (n) => hasClass(n, 'elementor-icon-list-text'))
      .map((n) => cleanText(textOf(n)))
      .filter(Boolean)
      .map((text) => ({ type: 'chip', text }));
  }
  if (type.startsWith('accordion.') || type.startsWith('toggle.')) {
    const titles = findAll(node, (n) => hasClass(n, 'elementor-tab-title'));
    const bodies = findAll(node, (n) => hasClass(n, 'elementor-tab-content'));
    return titles
      .map((t, i) => ({
        type: 'accordion',
        title: cleanText(textOf(t)),
        content: bodies[i] ? blockMarkup(bodies[i]) : '',
      }))
      .filter((block) => block.content);
  }
  if (type.startsWith('nested-accordion.')) {
    return findAll(node, (n) => n.tag === 'details')
      .map((details) => {
        const summary = findFirst(details, (n) => n.tag === 'summary');
        const title = summary
          ? cleanText(
              textOf(findFirst(summary, (n) => hasClass(n, 'e-n-accordion-item-title-text')) ?? summary),
            )
          : '';
        const body = elements(details).filter((n) => n.tag !== 'summary');
        const content = body
          .map((b) => sectionBlocks(b))
          .flat()
          .map((block) =>
            block.type === 'heading' ? `### ${block.text}` : (block.content ?? block.text ?? ''),
          )
          .filter(Boolean)
          .join('\n\n');
        return { type: 'accordion', title, content };
      })
      .filter((block) => block.content); // live panels with no body are dropped
  }
  if (/^(image|button|divider|spacer|icon|e-component)\./.test(type)) return [];
  unknownWidgets.set(type, (unknownWidgets.get(type) ?? 0) + 1);
  const text = blockMarkup(node);
  return text ? [{ type: 'text', content: text }] : [];
}

/** Widgets of a container in document order (nested containers flattened). */
function sectionBlocks(node) {
  const blocks = [];
  for (const child of elements(node)) {
    if (widgetType(child)) blocks.push(...widgetBlocks(child));
    else blocks.push(...sectionBlocks(child));
  }
  return blocks;
}

/** Detail-page tabs from the live nested-tabs widget: each direct child container of a panel is one section. */
function parseCourseTabs(html) {
  const bodyStart = html.search(/<body/i);
  const tree = parseHtml(bodyStart >= 0 ? html.slice(bodyStart) : html);
  const widget = findFirst(tree, (n) => (widgetType(n) ?? '').startsWith('nested-tabs.'));
  if (!widget) return [];
  const titles = findAll(widget, (n) => hasClass(n, 'e-n-tab-title'));
  const panels = findAll(widget, (n) => attr(n, 'role') === 'tabpanel');
  return titles
    .map((title, index) => {
      const label = cleanText(textOf(title));
      const panel = panels[index];
      if (!panel || !label) return undefined;
      const childContainers = elements(panel).filter(isContainer);
      const groups = childContainers.length ? childContainers : [panel];
      const sections = groups.map((group) => sectionBlocks(group)).filter((blocks) => blocks.length > 0);
      return sections.length ? { label, sections } : undefined;
    })
    .filter(Boolean);
}

function durationFromTabs(tabs) {
  for (const tab of tabs) {
    for (const block of tab.sections.flat()) {
      const text = block.content ?? block.text ?? '';
      const match = text.match(/Duration\s*:?\s*\**\s*([^\n]+)/i);
      if (match) {
        const value = match[1].replace(/\*\*/g, '').trim();
        if (value) return clamp(value, 300);
      }
    }
  }
  return undefined;
}

/** "Label: value" / "Label · value" lines of a text block (list markers and bold stripped). */
function factLines(text) {
  const out = [];
  for (const raw of String(text ?? '').split('\n')) {
    const line = raw
      .replace(/^[-+\s]+/, '')
      .replace(/\*\*/g, '')
      .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
      .trim();
    const colon = line.match(/^([A-Za-z][^:·]{1,59}?)\s*:\s*(\S.*)$/);
    const dot = line.match(/^([^·]{2,60}?)\s·\s(\S.*)$/);
    const hit = colon ?? dot;
    if (hit && /^(information|details|item)$/i.test(hit[1].trim()) && /^(details|value|information)$/i.test(hit[2].trim())) continue;
    if (hit) out.push({ label: hit[1].trim(), value: clamp(hit[2].trim(), 1000) });
  }
  return out;
}

/**
 * Quick-facts rows from the live "Quick facts" tab (plus any tab whose label mentions fees); `fees` are the rows whose
 * label mentions a fee or tuition. Duplicate labels keep their first value.
 */
function factsFromTabs(tabs) {
  const rows = [];
  for (const tab of tabs) {
    if (!/quick facts|fee|tuition|funding/i.test(tab.label)) continue;
    for (const block of tab.sections.flat()) {
      if (block.type !== 'text') continue;
      for (const row of factLines(block.content)) {
        if (/quick facts/i.test(tab.label) || /fee|tuition|bursar|scholarship/i.test(row.label)) rows.push(row);
      }
    }
  }
  const seen = new Set();
  const facts = rows.filter((row) => {
    const key = row.label.toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  const fees = facts.filter((row) => /fee|tuition/i.test(row.label));
  return { facts: facts.slice(0, 40), fees: fees.slice(0, 10) };
}

function descriptionFromTabs(tabs) {
  const about = tabs.find((t) => /about|overview/i.test(t.label)) ?? tabs[0];
  const text = about?.sections
    .flat()
    .find((b) => b.type === 'text' && !/^Duration/i.test(b.content))?.content;
  if (!text) return undefined;
  const firstParagraph = text
    .split('\n\n')[0]
    .replace(/\*\*/g, '')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1');
  return clamp(firstParagraph.replace(/\s+/g, ' '), 600);
}

// ------------------------------------------------------------------------------------ 1. frontend content

async function loadFrontendContent() {
  const src = path.join(frontendRoot, 'src');
  if (!existsSync(path.join(src, 'content', 'courses.ts'))) {
    throw new Error(`Frontend content not found at ${src}`);
  }
  const modules = [
    'about-us',
    'blog',
    'career',
    'contact',
    'courses',
    'home',
    'international-foundation-year',
    'languages',
    'legal',
    'medical-foundation',
    'navigation',
    'services',
    'shared',
  ];
  const entry = [
    ...modules.map((m, i) => `import * as m${i} from '@/content/${m}';`),
    `import * as siteConfigModule from '@/lib/site-config';`,
    `export const content = { ${modules.map((m, i) => `'${m}': m${i}`).join(', ')} };`,
    `export const siteConfig = siteConfigModule.siteConfig;`,
  ].join('\n');

  const result = await build({
    stdin: { contents: entry, resolveDir: src, loader: 'ts', sourcefile: 'seed-entry.ts' },
    bundle: true,
    platform: 'node',
    format: 'esm',
    write: false,
    logLevel: 'silent',
    alias: { '@': src },
    define: { 'process.env.NEXT_PUBLIC_SITE_URL': 'undefined' },
  });
  const bundlePath = path.join(cacheDir, 'frontend-content.mjs');
  writeFileSync(bundlePath, result.outputFiles[0].text);
  const loaded = await import(`${pathToFileURL(bundlePath).href}?t=${Date.now()}`);

  // Course categories, in the order of the `CourseCategory` union in src/types/index.ts.
  const types = readFileSync(path.join(src, 'types', 'index.ts'), 'utf8');
  const union = types.match(/export type CourseCategory =([\s\S]*?);/)?.[1] ?? '';
  const categoryOrder = [...union.matchAll(/'([^']+)'/g)].map((m) => m[1]);

  return { content: plain(loaded.content), siteConfig: plain(loaded.siteConfig), categoryOrder };
}

// ----------------------------------------------------------------------------------------- 2. live site

async function loadLiveData() {
  const posts = await fetchAllPages(`${LIVE}/wp-json/wp/v2/posts?_embed=wp:featuredmedia,wp:term`);
  const liveCourses = await fetchAllPages(
    `${LIVE}/wp-json/wp/v2/course?_fields=id,slug,link,title,course-tag`,
  );
  const courseTags = await fetchAllPages(`${LIVE}/wp-json/wp/v2/course-tag?_fields=id,slug,name,count`);
  const coursesPageHtml = await fetchText(`${LIVE}/courses/`);
  const homeHtml = await fetchText(`${LIVE}/`);
  return { posts, liveCourses, courseTags, coursesPageHtml, homeHtml };
}

async function fetchPages(urls, concurrency = 4) {
  const pages = new Map();
  let done = 0;
  await mapLimit(urls, concurrency, async (url) => {
    try {
      pages.set(url, await fetchText(url));
    } catch (error) {
      console.warn(`  ! not available: ${url} (${error.message})`);
    }
    done += 1;
    if (done % 25 === 0) console.log(`    fetched ${done}/${urls.length}`);
  });
  return pages;
}

// ------------------------------------------------------------------------------------------- 3. mapping

/** Frontend slug -> live JU course slug, where they differ (matched by title on the live site). */
const LIVE_COURSE_SLUG_ALIASES = {
  'ba-hons-fashion-management-and-marketing': 'ba-hons-fashion-management-marketing',
  'bmus-hons-music-production-and-sound-engineering': 'bmus-hons-music-production-sound-engineering',
  'bsc-hons-project-management': 'bsc-hons-project-management-2',
  'hnd-construction-management':
    'hnd-in-construction-management-for-england-construction-design-and-build-technician',
  'hnd-digital-technologies-cyber-security': 'hnd-in-digital-technologies-for-england-cyber-security',
  'foundation-degree-business-and-innovation-fda': 'accounting-and-finance',
};

/** Live `course-tag` slug -> programme type slug (the Home carousel card it belongs to). */
const COURSE_TAG_TO_PROGRAMME = {
  'undergraduate-bsc-hons': 'undergraduate',
  postgraduate: 'postgraduate',
  foundation: 'foundation',
  'distance-learning': 'distance-learning',
  certhe: 'certhe',
  'fda-fdsc': 'fda-fdsc',
  'hnc-hnd': 'hnc-hnd',
};

/** Subject category for live courses the frontend does not list (first matching rule wins). */
const CATEGORY_RULES = [
  [/psycholog|counselling/i, 'Psychology'],
  [/crimin|policing|forensic|crime/i, 'Criminology & Policing'],
  [/\bLLB\b|\bLLM\b|\blaw\b|legal|bar practice|\bmlaw\b|solicitor/i, 'Law'],
  [/nursing|health|\bcare\b|wellbeing|well-being/i, 'Health & Social Care'],
  [/construction/i, 'Construction & Built Environment'],
  [/music|\bmmus\b|\bbmus\b/i, 'Music and Performing Arts'],
  [/fashion|graphic|design|games art/i, 'Fashion & Creative Arts'],
  [/hospitality|tourism|events/i, 'Hospitality & Tourism'],
  [/\bMBA\b|business administration/i, 'Business & Management'],
  [/comput|cyber|software|data|digital technolog|engineering|fintech|artificial/i, 'Computing & Technology'],
  [/foundation courses|degrees with a foundation year/i, 'Foundation & Pathways'],
];
const EXTRA_CATEGORIES = ['Criminology & Policing'];
const categorise = (title) => CATEGORY_RULES.find(([re]) => re.test(title))?.[1] ?? 'Business & Management';

const fullTitle = (title) => (title.includes(SITE_NAME) ? title : `${title} | ${SITE_NAME}`);

/** Live course slugs in the order the `/courses/` page lists them. */
const courseOrderFrom = (html) => {
  const order = [];
  for (const match of html.matchAll(/href="https:\/\/joinuniversity\.org\.uk\/course\/([a-z0-9-]+)\/?"/g)) {
    if (!order.includes(match[1])) order.push(match[1]);
  }
  return order;
};

async function main() {
  console.log(`Frontend: ${frontendRoot}`);
  const { content, siteConfig, categoryOrder } = await loadFrontendContent();
  console.log(`Live site: ${LIVE}${offline ? ' (offline cache)' : ''}`);
  const { posts, liveCourses, courseTags, coursesPageHtml, homeHtml } = await loadLiveData();

  const c = content;
  const notes = [];

  // ---------------------------------------------------------------------- site settings
  const settings = [
    {
      key: 'site',
      name: siteConfig.name,
      shortName: siteConfig.shortName,
      title: siteConfig.title,
      description: siteConfig.description,
      url: siteConfig.url,
      locale: siteConfig.locale,
      founded: siteConfig.founded,
      phone: siteConfig.phone,
      phones: siteConfig.phones,
      email: siteConfig.email,
      address: siteConfig.address,
      addressMapUrl: siteConfig.addressMapUrl,
      whatsapp: siteConfig.whatsapp,
      companyRegistration: siteConfig.companyRegistration,
      developer: siteConfig.developer,
      socials: siteConfig.socials,
      videoChannel: siteConfig.videoChannel,
      googleReviews: siteConfig.googleReviews,
      businessHours: c.contact.businessHours.map((h) => h.label),
      defaultOgImage: { src: '/images/shared/graduate.webp', alt: siteConfig.name },
      themeColor: '#1B285A',
    },
  ];

  // ---------------------------------------------------------------------- navigation
  const nav = c.navigation;
  const navigation = [
    {
      key: 'header',
      label: 'Header navigation',
      items: nav.mainNav,
      ctas: [
        { key: 'headerCta', ...nav.headerCta },
        { key: 'topBarCta', ...nav.topBarCta },
      ],
      columns: [],
      extras: {},
    },
    {
      key: 'mobile-extra',
      label: 'Mobile-only extra items',
      items: nav.mobileExtraNav,
      ctas: [],
      columns: [],
      extras: {},
    },
    {
      key: 'footer',
      label: 'Footer',
      items: [],
      ctas: [{ key: 'readMore', ...nav.footerContent.readMore }],
      columns: nav.footerContent.columns,
      extras: {
        about: nav.footerContent.about,
        socialHeading: nav.footerContent.socialHeading,
        copyright: nav.footerContent.copyright,
        contactTitle: nav.footerContent.contactTitle,
        whatsAppLabels: nav.whatsAppLabels,
      },
    },
  ];

  // ---------------------------------------------------------------------- programme types
  const programmeTypes = c.home.homeProgrammes.map((card, index) => ({
    name: card.title,
    slug: slugify(card.title),
    description: card.description,
    iconSrc: card.iconSrc,
    href: card.href,
    order: index + 1,
    showOnHome: true,
    isActive: true,
  }));
  const programmeSlugs = new Set(programmeTypes.map((p) => p.slug));
  const tagById = new Map(courseTags.map((t) => [t.id, t]));
  for (const tag of courseTags) {
    const mapped = COURSE_TAG_TO_PROGRAMME[tag.slug];
    if (!mapped || !programmeSlugs.has(mapped))
      notes.push(`Live course-tag "${tag.slug}" has no programme type`);
  }

  // ---------------------------------------------------------------------- courses (live catalogue + frontend)
  const frontendCourses = c.courses.courses;
  const liveBySlug = new Map(liveCourses.map((course) => [course.slug, course]));
  const liveTitleOf = (course) => cleanText(course.title.rendered);
  // Live duplicates (`<slug>-2` re-posts with the same title as `<slug>`) are skipped.
  const skippedDuplicates = liveCourses.filter((course) => {
    const base = course.slug.replace(/-\d+$/, '');
    const original = base !== course.slug ? liveBySlug.get(base) : undefined;
    return original && liveTitleOf(original) === liveTitleOf(course);
  });
  // Live duplicates are still live pages: they are seeded under their live slug, kept out of the directory, and their
  // canonical points at the original.
  const duplicateOf = new Map(
    skippedDuplicates.map((course) => [course.slug, course.slug.replace(/-\d+$/, '')]),
  );
  if (skippedDuplicates.length)
    notes.push(
      `Live duplicate course posts seeded outside the directory: ${skippedDuplicates.map((d) => d.slug).join(', ')}`,
    );

  const liveToFrontend = new Map();
  for (const course of frontendCourses) {
    const liveSlug = LIVE_COURSE_SLUG_ALIASES[course.slug] ?? course.slug;
    if (liveBySlug.has(liveSlug)) liveToFrontend.set(liveSlug, course);
  }
  const order = courseOrderFrom(coursesPageHtml).filter((slug) => !duplicateOf.has(slug));
  for (const course of liveCourses)
    if (!order.includes(course.slug) && !duplicateOf.has(course.slug)) order.push(course.slug);

  const included = liveCourses;
  console.log(`  fetching ${included.length} live course pages…`);
  const coursePages = await fetchPages(included.map((course) => course.link), 2);

  const LIVE_TO_OUR_SLUG = new Map([...liveToFrontend].map(([liveSlug, course]) => [liveSlug, course.slug]));
  const courseDocs = [];
  const untagged = [];
  const courseSeo = new Map();
  for (const live of included) {
    const local = liveToFrontend.get(live.slug);
    const html = coursePages.get(live.link) ?? '';
    const tabs = html ? parseCourseTabs(html) : [];
    const head = html ? parseHead(html) : {};
    const title = liveTitleOf(live);
    const types = [
      ...new Set(
        (live['course-tag'] ?? [])
          .map((id) => COURSE_TAG_TO_PROGRAMME[tagById.get(id)?.slug])
          .filter(Boolean),
      ),
    ];
    if (types.length === 0) {
      // Untagged live posts: infer the level from the award in the title.
      types.push(
        /^(M|LLM|PG|Executive|Master|Legal Practice|BAR)/i.test(title) ? 'postgraduate' : 'undergraduate',
      );
      untagged.push(live.slug);
    }
    const slug = local?.slug ?? live.slug;
    const level =
      (live['course-tag'] ?? []).map((id) => tagById.get(id)?.name).find(Boolean) ??
      programmeTypes.find((p) => p.slug === types[0])?.name;
    const { facts, fees } = factsFromTabs(tabs);
    const noindex = /noindex/i.test(head.robots ?? '');
    const duplicate = duplicateOf.get(live.slug);
    if (!tabs.length) notes.push(`Course "${live.slug}": no detail tabs found on the live page`);
    const doc = {
      slug,
      title: local ? local.title : title,
      directoryTitle: local?.directoryTitle ?? (local && local.title !== title ? title : undefined),
      category: local?.category ?? categorise(title),
      programmeTypes: types,
      level: level ? cleanText(level) : undefined,
      facts,
      fees,
      image: local?.image,
      heroImage: local?.heroImage,
      description: local?.description ?? descriptionFromTabs(tabs),
      duration: local?.duration ?? durationFromTabs(tabs),
      highlights: local?.highlights ?? [],
      curriculum: local?.curriculum ?? [],
      tabs: tabs.length ? tabs : (local?.tabs ?? []),
      directoryOrder: duplicate ? null : order.indexOf(live.slug) + 1,
      featuredOrder: local?.featuredOrder,
      liveUrl: live.link,
      isPublished: true,
      seo: {
        metaTitle: head.title ? clamp(head.title, 200) : undefined,
        metaDescription: head.description ? clamp(head.description, 320) : undefined,
        canonicalUrl: `/course/${slug}`,
        robotsIndex: !noindex,
      },
    };
    if (duplicate) doc.seo.canonicalUrl = `/course/${LIVE_TO_OUR_SLUG.get(duplicate) ?? duplicate}`;
    courseSeo.set(slug, head);
    courseDocs.push(plain(doc));
  }
  if (untagged.length)
    notes.push(
      `${untagged.length} live courses have no course-tag; programme type inferred from the award: ${untagged.join(', ')}`,
    );
  // Frontend courses (sister-site snapshot) that JU does not offer live: kept unpublished for the admin to review.
  for (const course of frontendCourses) {
    if (courseDocs.some((doc) => doc.slug === course.slug)) continue;
    notes.push(`Frontend course "${course.slug}" has no live JU page - seeded unpublished`);
    courseDocs.push(
      plain({
        slug: course.slug,
        title: course.title,
        directoryTitle: course.directoryTitle,
        category: course.category,
        programmeTypes: [],
        image: course.image,
        heroImage: course.heroImage,
        description: course.description,
        duration: course.duration,
        highlights: course.highlights ?? [],
        curriculum: course.curriculum ?? [],
        tabs: course.tabs ?? [],
        directoryOrder: null,
        featuredOrder: course.featuredOrder,
        isPublished: false,
      }),
    );
  }
  courseDocs.sort((a, b) => (a.directoryOrder ?? 9999) - (b.directoryOrder ?? 9999));

  // ---------------------------------------------------------------------- course categories
  const usedCategories = [...new Set(courseDocs.map((course) => course.category))];
  const allCategories = [
    ...categoryOrder,
    ...EXTRA_CATEGORIES.filter((name) => !categoryOrder.includes(name)),
  ];
  for (const name of usedCategories) {
    if (!allCategories.includes(name)) throw new Error(`Course category "${name}" is not defined`);
  }
  const courseCategories = allCategories.map((name, index) => ({
    name,
    slug: slugify(name),
    order: index + 1,
    showOnHome: false,
    isActive: true,
  }));

  // ---------------------------------------------------------------------- blog
  const frontendPosts = new Map(
    c.blog.blogPosts.map((p) => [new URL(p.href).pathname.replace(/^\/|\/$/g, ''), p]),
  );
  const published = posts.filter((p) => p.status === 'publish');
  const postPages = await fetchPages(published.map((p) => p.link));
  const blogPosts = published.map((p) => {
    const local = frontendPosts.get(p.slug);
    const media = p._embedded?.['wp:featuredmedia']?.[0];
    const terms = (p._embedded?.['wp:term'] ?? []).flat();
    const tags = terms.filter((t) => t.taxonomy === 'post_tag').map((t) => decodeEntities(t.name));
    const category = terms.find((t) => t.taxonomy === 'category')?.name;
    const pageHtml = postPages.get(p.link);
    const head = pageHtml ? parseHead(pageHtml) : {};
    const title = cleanText(p.title.rendered);
    const coverImage = local
      ? local.image
      : media?.source_url
        ? { src: media.source_url, alt: decodeEntities(media.alt_text || title) }
        : undefined;
    return plain({
      slug: p.slug,
      title,
      excerpt: clamp(stripTags(p.excerpt.rendered), 600),
      content: p.content.rendered,
      coverImage,
      author: local?.author ?? DEFAULT_AUTHOR,
      category: category ? decodeEntities(category) : undefined,
      tags,
      status: 'published',
      publishedAt: new Date(`${p.date_gmt}Z`).toISOString(),
      source: 'wordpress',
      legacyUrl: p.link,
      seo: {
        metaTitle: head.title ? clamp(head.title, 200) : undefined,
        metaDescription: head.description ? clamp(head.description, 320) : undefined,
        canonicalUrl: `/blog/${p.slug}`,
        ogImageUrl: coverImage?.src,
        robotsIndex: !/noindex/i.test(head.robots ?? ''),
      },
    });
  });
  for (const [slug, card] of frontendPosts) {
    if (blogPosts.some((p) => p.slug === slug)) continue;
    notes.push(`Blog card "${slug}" has no live article - seeded as an empty draft`);
    blogPosts.push(
      plain({
        slug,
        title: card.title,
        excerpt: '',
        content: '',
        coverImage: card.image,
        author: card.author,
        tags: [],
        status: 'draft',
        publishedAt: new Date(`${card.date} 12:00 UTC`).toISOString(),
        source: 'wordpress',
        legacyUrl: card.href,
        seo: { canonicalUrl: `/blog/${slug}`, ogImageUrl: card.image.src, robotsIndex: true },
      }),
    );
  }
  blogPosts.sort((a, b) => b.publishedAt.localeCompare(a.publishedAt));

  // ---------------------------------------------------------------------- team members, testimonials, gallery
  const teamMembers = c['about-us'].meetOurExperts.members.map((member, index) => ({
    slug: slugify(member.name),
    name: member.name,
    role: member.role,
    company: member.company,
    photo: member.photo,
    summary: member.summary,
    bio: member.bio,
    order: index + 1,
    isPublished: true,
  }));

  /** No reviews widget on the live JU site or in the frontend: the collection is seeded empty. */
  const testimonials = [];

  const gallery = [
    ...c.home.lifeAtJu.photos.map((photo, index) => ({
      key: `life-at-ju-${index + 1}`,
      album: 'life-at-ju',
      type: 'photo',
      src: photo.src,
      alt: photo.alt,
      order: index + 1,
      isPublished: true,
    })),
    ...c.home.videoShorts.items.map((video, index) => ({
      key: `video-short-${index + 1}`,
      album: 'video-shorts',
      type: 'video',
      src: video.src,
      title: video.title,
      alt: video.title,
      width: 279,
      height: 496,
      order: index + 1,
      isPublished: true,
    })),
  ];

  // ---------------------------------------------------------------------- pages (section JSON keyed by export name)
  const omit = (obj, keys) => Object.fromEntries(Object.entries(obj).filter(([k]) => !keys.includes(k)));
  const sectionsOf = (module, skip = []) =>
    omit(module, skip.concat(Object.keys(module).filter((k) => /Metadata$/.test(k))));

  const home = sectionsOf(c.home);
  home.homeProgrammes = { source: { collection: 'programme-types', filter: { showOnHome: true } } };
  home.lifeAtJu = {
    ...omit(home.lifeAtJu, ['photos']),
    source: { collection: 'gallery', album: 'life-at-ju' },
  };
  home.videoShorts = {
    ...omit(home.videoShorts, ['items']),
    source: { collection: 'gallery', album: 'video-shorts' },
  };

  const about = sectionsOf(c['about-us']);
  about.meetOurExperts = {
    ...omit(about.meetOurExperts, ['members']),
    source: { collection: 'team-members' },
  };

  // The Courses sidebar in the frontend is still the sister-site snapshot; the live JU sidebar uses the site chrome.
  const coursesPage = {
    ...c.courses.coursesPage,
    sidebar: {
      ...c.courses.coursesPage.sidebar,
      phones: siteConfig.phones,
      hours: c.contact.businessHours.map((h) => h.label),
    },
  };

  const pages = [
    { slug: 'home', title: 'Home', path: '/', sections: home },
    { slug: 'about-us', title: 'About Us', path: '/about-us', sections: about },
    {
      slug: 'courses',
      title: 'Courses',
      path: '/courses',
      sections: { coursesPage, featuredCoursesSection: c.courses.featuredCoursesSection },
    },
    {
      slug: 'course-detail',
      title: 'Course detail template',
      path: '/course/[name]',
      sections: { courseDetailPage: c.courses.courseDetailPage },
    },
    {
      slug: 'medical-foundation',
      title: 'Medical Foundation',
      path: '/medical-foundation',
      sections: sectionsOf(c['medical-foundation']),
    },
    {
      slug: 'international-foundation-year',
      title: 'International Foundation Year',
      path: '/international-foundation-year',
      sections: sectionsOf(c['international-foundation-year']),
    },
    { slug: 'services', title: 'Services', path: '/services', sections: sectionsOf(c.services) },
    {
      slug: 'privacy-policy',
      title: 'Privacy Policy',
      path: '/privacy-policy',
      sections: { legalDocument: c.legal.privacyPolicy },
    },
    {
      slug: 'blog',
      title: 'Blog',
      path: '/blog',
      sections: { blogHero: c.blog.blogHero, blogIntro: c.blog.blogIntro },
    },
    { slug: 'career', title: 'Career', path: '/career', sections: sectionsOf(c.career) },
    { slug: 'contact', title: 'Contact', path: '/contact', sections: sectionsOf(c.contact) },
    {
      slug: 'shared',
      title: 'Shared blocks (all pages)',
      path: '*',
      sections: {
        ...c.shared,
        languagesTitle: c.languages.languagesTitle,
        languages: c.languages.languages,
      },
    },
  ].map((page) => plain({ ...page, status: 'published' }));

  // ---------------------------------------------------------------------- page SEO (every frontend route)
  const defaultOg = '/images/shared/graduate.webp';
  const seoRow = ({
    path: pagePath,
    pageTitle,
    title,
    description,
    absolute = false,
    priority,
    image,
    index = true,
    ogType = 'website',
    changeFrequency = 'monthly',
  }) =>
    plain({
      pageSlug: pagePath,
      locale: 'en',
      pageTitle,
      metaTitle: absolute ? title : fullTitle(title),
      metaDescription: description,
      canonicalUrl: pagePath,
      robotsIndex: index,
      robotsFollow: true,
      ogTitle: title,
      ogDescription: description,
      ogImageUrl: image?.src ?? defaultOg,
      ogImageAlt: image?.alt ?? siteConfig.name,
      ogType,
      twitterCard: 'summary_large_image',
      sitemapEnabled: index,
      sitemapPriority: priority,
      sitemapChangeFrequency: changeFrequency,
      isActive: true,
    });

  const STATIC_PAGES = [
    { path: '/', pageTitle: 'Home', fe: c.home.homeMetadata, absolute: true, priority: 1, live: '/' },
    { path: '/about-us', pageTitle: 'About Us', fe: c['about-us'].aboutMetadata, absolute: true, priority: 0.8, live: '/about/' },
    {
      path: '/courses',
      pageTitle: 'Courses',
      fe: { title: 'Courses', description: c.courses.coursesPage.intro.description },
      priority: 0.9,
      live: '/courses/',
    },
    {
      path: '/medical-foundation',
      pageTitle: 'Medical Foundation',
      fe: c['medical-foundation'].medicalMetadata,
      priority: 0.8,
      live: '/medical-foundation-programme/',
    },
    {
      path: '/international-foundation-year',
      pageTitle: 'International Foundation Year',
      fe: c['international-foundation-year'].ifyMetadata,
      priority: 0.8,
      live: '/international-foundation-year/',
    },
    { path: '/services', pageTitle: 'Services', fe: c.services.servicesMetadata, priority: 0.8, live: '/services/' },
    { path: '/blog', pageTitle: 'Blog', fe: c.blog.blogMetadata, absolute: true, priority: 0.6, live: '/blog/', changeFrequency: 'weekly' },
    { path: '/career', pageTitle: 'Career', fe: c.career.careerMetadata, absolute: true, priority: 0.5, live: '/career/' },
    { path: '/contact', pageTitle: 'Contact', fe: c.contact.contactMetadata, absolute: true, priority: 0.7, live: '/contact/' },
    {
      path: '/privacy-policy',
      pageTitle: 'Privacy Policy',
      fe: c.legal.privacyMetadata,
      absolute: true,
      priority: 0.3,
      live: '/privacy-policy/',
      changeFrequency: 'yearly',
    },
  ];
  // The live <head> of each static page, fetched one at a time (polite to the live server).
  const staticHeads = new Map();
  for (const page of STATIC_PAGES) {
    try {
      staticHeads.set(page.path, parseHead(await fetchText(`${LIVE}${page.live}`)));
    } catch (error) {
      notes.push(`Static page ${page.path}: live head not available (${error.message})`);
    }
  }
  const usefulDescription = (text) => Boolean(text) && text.length >= 40;
  const staticSeo = STATIC_PAGES.map((page) => {
    const head = staticHeads.get(page.path) ?? {};
    const useLive = Boolean(head.title && usefulDescription(head.description));
    return seoRow({
      path: page.path,
      pageTitle: page.pageTitle,
      title: useLive ? head.title : page.fe.title,
      description: useLive ? head.description : page.fe.description,
      absolute: useLive || page.absolute,
      priority: page.priority,
      changeFrequency: page.changeFrequency,
      index: head.title ? !/noindex/i.test(head.robots ?? '') : true,
    });
  });
  notes.push(
    `Static page SEO: ${STATIC_PAGES.filter((p) => staticHeads.get(p.path)?.title && usefulDescription(staticHeads.get(p.path)?.description)).length}/${STATIC_PAGES.length} taken from the live <head>, the rest from the frontend; ${staticSeo.filter((r) => !r.robotsIndex).length} noindex`,
  );

  const courseSeoRows = courseDocs.map((course) => {
    const head = courseSeo.get(course.slug) ?? {};
    const row = seoRow({
      path: `/course/${course.slug}`,
      pageTitle: course.title,
      title: head.title ?? course.title,
      absolute: Boolean(head.title),
      description:
        head.description ??
        course.description ??
        `${course.title} — ${course.category}. Free, expert guidance from ${siteConfig.name} to choose the right course and apply with confidence.`,
      priority: 0.7,
      image: course.image,
      index: course.isPublished && course.seo?.robotsIndex !== false,
    });
    if (course.seo?.canonicalUrl) row.canonicalUrl = course.seo.canonicalUrl;
    return row;
  });

  const blogSeoRows = blogPosts
    .filter((post) => post.status === 'published')
    .map((post) => {
      const row = seoRow({
        path: `/blog/${post.slug}`,
        pageTitle: post.title,
        title: post.seo.metaTitle ?? post.title,
        description: post.seo.metaDescription ?? post.excerpt,
        absolute: Boolean(post.seo.metaTitle),
        priority: 0.5,
        image: post.coverImage,
        ogType: 'article',
        changeFrequency: 'yearly',
        index: post.seo.robotsIndex !== false,
      });
      row.ogTitle = clamp(post.title, 200);
      return row;
    });

  // Course categories are not routes on the new site: they carry SEO for the admin / future category pages only.
  for (const category of courseCategories) {
    const count = courseDocs.filter((d) => d.isPublished && d.category === category.name).length;
    const description = `Explore ${count} ${category.name} course${count === 1 ? '' : 's'} at UK universities and colleges. ${siteConfig.name} offers free, expert guidance to choose the right course and apply with confidence.`;
    category.description ??= description;
    category.seo = {
      metaTitle: `${category.name} Courses | ${SITE_NAME}`,
      metaDescription: clamp(description, 320),
      canonicalUrl: `/courses?category=${category.slug}`,
      ogImageUrl: defaultOg,
      robotsIndex: true,
    };
  }

  const pageSeo = [...staticSeo, ...courseSeoRows, ...blogSeoRows];
  for (const row of pageSeo) {
    row.metaDescription = clamp(row.metaDescription, 320);
    row.ogDescription = clamp(row.ogDescription, 320);
    row.metaTitle = clamp(row.metaTitle, 200);
    row.ogTitle = clamp(row.ogTitle, 200);
  }

  // ---------------------------------------------------------------------- local media check
  const output = {
    'site-settings.json': settings,
    'navigation.json': navigation,
    'course-categories.json': plain(courseCategories),
    'programme-types.json': programmeTypes,
    'courses.json': courseDocs,
    'blog-posts.json': blogPosts,
    'pages.json': pages,
    'page-seo.json': pageSeo,
    'team-members.json': teamMembers,
    'testimonials.json': testimonials,
    'gallery.json': gallery,
  };
  const missing = new Set();
  const visit = (value) => {
    if (typeof value === 'string') {
      if (/^\/(images|videos)\//.test(value) && !existsSync(path.join(frontendRoot, 'public', value)))
        missing.add(value);
    } else if (Array.isArray(value)) value.forEach(visit);
    else if (value && typeof value === 'object') Object.values(value).forEach(visit);
  };
  for (const [name, data] of Object.entries(output)) if (name !== 'blog-posts.json') visit(data);
  blogPosts.forEach((post) => visit(post.coverImage));
  if (missing.size) notes.push(`Media paths missing from the frontend's public/: ${[...missing].join(', ')}`);

  console.log(`Writing ${outDir}`);
  for (const [name, data] of Object.entries(output)) writeJson(name, data);

  const homeLinks = courseOrderFrom(homeHtml);
  const unmatchedHome = homeLinks.filter((slug) => !liveToFrontend.has(slug));
  if (unmatchedHome.length)
    notes.push(
      `Live Home links courses the frontend Subject Areas rows do not use: ${unmatchedHome.join(', ')}`,
    );
  if (unknownWidgets.size)
    notes.push(
      `Unhandled Elementor widgets in course tabs (kept as text): ${[...unknownWidgets]
        .map(([k, v]) => `${k}×${v}`)
        .join(', ')}`,
    );
  notes.push(
    `Live site has ${liveCourses.length} course posts (${skippedDuplicates.length} duplicates skipped); ` +
      `${liveToFrontend.size} map onto frontend slugs; seeded ${courseDocs.length} courses.`,
  );
  for (const note of notes) console.log(`  note: ${note}`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
