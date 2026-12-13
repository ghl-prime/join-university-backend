#!/usr/bin/env node
/**
 * Regenerates `seed/data/*.json` from
 *   1. the JU Next.js frontend's typed content (`../frontend/src/content/*.ts`, `src/lib/site-config.ts`) — the
 *      canonical copy of the site, bundled with esbuild and evaluated (read-only, nothing in the frontend is touched);
 *   2. the live WordPress site (https://joinuniversity.org.uk) for what the frontend does not hold: full blog post
 *      bodies, tags, dates, and live <title>/<meta description> of blog posts and course pages.
 *
 * Usage:
 *   node scripts/extract-seed-data.mjs                 # frontend + live site (live responses cached in the OS temp dir)
 *   node scripts/extract-seed-data.mjs --offline       # only use the cache (fails for live data that is not cached)
 *   node scripts/extract-seed-data.mjs --frontend=PATH # frontend folder (default ../frontend)
 *
 *   3. every live course page (190 courses): quick facts, tabs (About / Modules / Entry requirements / Careers ...),
 *      level (course tags) and live SEO; courses the frontend does not list get their own seed record under the live slug.
 *
 * Live pages are fetched sequentially with a short delay; for course pages only the extracted fragment is cached.
 * Images are never downloaded: image fields point at the frontend's existing public paths (`/images/...`). Blog posts
 * that have no local image keep their live WordPress image URL.
 */
import { build } from 'esbuild';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import {
  durationOf,
  guessCategory,
  inferLevel,
  niceTitle,
  parseCourseBody,
  summaryOf,
} from './live-courses.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const backendRoot = path.resolve(here, '..');
const args = new Map(
  process.argv.slice(2).map((arg) => {
    const [key, value] = arg.replace(/^--/, '').split('=');
    return [key, value ?? 'true'];
  }),
);
const frontendRoot = path.resolve(backendRoot, args.get('frontend') ?? '../frontend');
const offline = args.has('offline');
const outDir = path.join(backendRoot, 'seed', 'data');
const cacheDir = path.join(tmpdir(), 'llc-seed-cache');
mkdirSync(cacheDir, { recursive: true });
mkdirSync(outDir, { recursive: true });

const LIVE = 'https://joinuniversity.org.uk';
const USER_AGENT = 'Mozilla/5.0 (compatible; JU-site-asset-import/1.0)';
const SITE_NAME = 'Join University';

// ---------------------------------------------------------------------------------------------- helpers

const cachePath = (url) => path.join(cacheDir, `${createHash('sha1').update(url).digest('hex')}.cache`);

async function fetchText(url) {
  const file = cachePath(url);
  if (existsSync(file)) return readFileSync(file, 'utf8');
  if (offline) throw new Error(`Not cached (offline mode): ${url}`);
  const text = await fetchLive(url);
  writeFileSync(file, text);
  return text;
}

/** Plain GET of a live URL (generic user agent, polite pause, one retry). */
async function fetchLive(url) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      await sleep(250);
      const response = await fetch(url, {
        headers: { 'User-Agent': USER_AGENT },
        signal: AbortSignal.timeout(30_000),
      });
      if (!response.ok) throw new Error(`${response.status} for ${url}`);
      return await response.text();
    } catch (error) {
      if (attempt >= 2 || /^4\d\d /.test(String(error.message))) throw error;
      await sleep(1500);
    }
  }
}

/**
 * A live course page reduced to what the seed needs: parsed <head> data + the body between the page title and the
 * footer (scripts/styles/SVG stripped), so the cache stays small.
 */
async function fetchCoursePage(url) {
  const file = cachePath(`course-fragment:${url}`);
  if (existsSync(file)) return JSON.parse(readFileSync(file, 'utf8'));
  if (offline) throw new Error(`Not cached (offline mode): ${url}`);
  const html = await fetchLive(url);
  const bodyStart = html.search(/<h1[\s>]/i);
  const bodyEnd = html.search(/<footer[\s>]/i);
  const body = html
    .slice(bodyStart < 0 ? 0 : bodyStart, bodyEnd < 0 ? undefined : bodyEnd)
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<svg[\s\S]*?<\/svg>/gi, '')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, '');
  const fragment = { head: parseHead(html), body };
  writeFileSync(file, JSON.stringify(fragment));
  return fragment;
}

const fetchJson = async (url) => JSON.parse(await fetchText(url));

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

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
    title: title ? decodeEntities(title).replace(/\s+/g, ' ').trim() : undefined,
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
    'international-foundation-year-application',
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
  const posts = [];
  for (let page = 1; page <= 10; page += 1) {
    const batch = await fetchJson(
      `${LIVE}/wp-json/wp/v2/posts?per_page=100&page=${page}&_embed=wp:featuredmedia,wp:term,author`,
    ).catch((error) => {
      if (page > 1 && /400/.test(String(error))) return [];
      throw error;
    });
    posts.push(...batch);
    if (batch.length < 100) break;
  }

  const liveCourses = [];
  for (let page = 1; page <= 10; page += 1) {
    const batch = await fetchJson(
      `${LIVE}/wp-json/wp/v2/course?per_page=100&page=${page}&_fields=id,slug,link,title,course-tag,date_gmt,modified_gmt,status`,
    ).catch((error) => {
      if (page > 1 && /400/.test(String(error))) return [];
      throw error;
    });
    liveCourses.push(...batch);
    if (batch.length < 100) break;
  }
  const courseTags = new Map(
    (await fetchJson(`${LIVE}/wp-json/wp/v2/course-tag?per_page=100&_fields=id,name,slug`)).map((t) => [
      t.id,
      decodeEntities(t.name),
    ]),
  );
  return { posts, liveCourses, courseTags };
}

/** <head> data of live pages, fetched one at a time; only the parsed head is cached. */
async function fetchHeads(urls) {
  const heads = new Map();
  for (const url of urls) {
    try {
      const file = cachePath(`head:${url}`);
      if (existsSync(file)) {
        heads.set(url, JSON.parse(readFileSync(file, 'utf8')));
        continue;
      }
      if (offline) throw new Error('not cached (offline mode)');
      const head = parseHead(await fetchLive(url));
      writeFileSync(file, JSON.stringify(head));
      heads.set(url, head);
    } catch (error) {
      console.warn(`  ! head not available for ${url}: ${error.message}`);
    }
  }
  return heads;
}

// ------------------------------------------------------------------------------------------- 3. mapping

const slugify = (value) =>
  String(value)
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

/** Our slug -> live WordPress course slug, where they differ (matched by title on the live site). */
const LIVE_COURSE_SLUG_ALIASES = {
  'ba-hons-fashion-management-and-marketing': 'ba-hons-fashion-management-marketing',
  'bmus-hons-music-production-and-sound-engineering': 'bmus-hons-music-production-sound-engineering',
  'hnd-construction-management':
    'hnd-in-construction-management-for-england-construction-design-and-build-technician',
  'hnd-digital-technologies-cyber-security': 'hnd-in-digital-technologies-for-england-cyber-security',
  'foundation-degree-business-and-innovation-fda': 'accounting-and-finance',
};

const fullTitle = (title) => (title.includes(SITE_NAME) ? title : `${title} | ${SITE_NAME}`);

async function main() {
  console.log(`Frontend: ${frontendRoot}`);
  const { content, siteConfig, categoryOrder } = await loadFrontendContent();
  console.log(`Live site: ${LIVE}${offline ? ' (offline cache)' : ''}`);
  const { posts, liveCourses, courseTags } = await loadLiveData();
  console.log(`  ${liveCourses.length} live courses, ${posts.length} live posts`);

  const c = content;
  const courses = c.courses.courses;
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
      phones: [...siteConfig.phones, ...c.courses.coursesPage.sidebar.phones].filter(
        (p, i, all) => all.findIndex((q) => q.href === p.href) === i,
      ),
      email: siteConfig.email,
      address: siteConfig.address,
      whatsapp: siteConfig.whatsapp,
      companyRegistration: siteConfig.companyRegistration,
      developer: siteConfig.developer,
      socials: siteConfig.socials,
      youtubeShorts: siteConfig.youtubeShorts,
      googleReviews: {
        ...siteConfig.googleReviews,
        name: c.home.testimonials.summary.name,
        avatar: c.home.testimonials.summary.avatar,
        writeReviewLabel: c.home.testimonials.summary.writeReview,
      },
      businessHours: c.contact.contactCard.hours.map((h) => h.label),
      defaultOgImage: { src: '/images/shared/graduate.webp', alt: siteConfig.name },
      themeColor: '#1B285A',
    },
  ];

  // ---------------------------------------------------------------------- navigation
  const nav = c.navigation;
  // The legal pages now exist in the new site: link them internally instead of to the live WordPress pages.
  const INTERNAL_PAGES = new Set(['/privacy-policy', '/cookies-policy', '/legal-disclaimer']);
  const internalise = (item) => {
    if (!item.href.startsWith(siteConfig.url)) return item;
    const pathname = new URL(item.href).pathname.replace(/\/$/, '');
    if (!INTERNAL_PAGES.has(pathname)) return item;
    return { label: item.label, href: pathname };
  };
  const footerColumns = nav.footerContent.columns.map((column) => ({
    ...column,
    items: column.items.map(internalise),
  }));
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
      columns: footerColumns,
      extras: {
        about: nav.footerContent.about,
        socialHeading: nav.footerContent.socialHeading,
        copyright: nav.footerContent.copyright,
        contactTitle: nav.footerContent.contactTitle,
        whatsAppLabels: nav.whatsAppLabels,
      },
    },
  ];

  // ---------------------------------------------------------------------- course categories
  const homeSubjects = c.home.studyFlexibly.subjects;
  const usedCategories = new Set(courses.map((course) => course.category));
  const courseCategories = categoryOrder.map((name, index) => ({
    name,
    slug: slugify(name),
    order: index + 1,
    showOnHome: homeSubjects.includes(name),
    homeOrder: homeSubjects.includes(name) ? homeSubjects.indexOf(name) + 1 : undefined,
    isActive: true,
  }));
  for (const name of usedCategories) {
    if (!categoryOrder.includes(name)) throw new Error(`Course category "${name}" missing from the union`);
  }

  // ---------------------------------------------------------------------- courses
  // Every live course page, one at a time (also gives quick facts, level and live SEO for the curated courses).
  const livePages = new Map();
  for (const [index, liveCourse] of liveCourses.entries()) {
    try {
      const fragment = await fetchCoursePage(liveCourse.link);
      livePages.set(liveCourse.slug, { ...parseCourseBody(fragment.body), head: fragment.head });
    } catch (error) {
      console.warn(`  ! course page not available for ${liveCourse.slug}: ${error.message}`);
    }
    if ((index + 1) % 40 === 0) console.log(`  ... ${index + 1}/${liveCourses.length} live course pages`);
  }
  const liveBySlug = new Map(liveCourses.map((course) => [course.slug, course]));
  const liveSlugOf = (slug) => LIVE_COURSE_SLUG_ALIASES[slug] ?? slug;
  const levelOf = (live, title) => {
    const tags = (live?.['course-tag'] ?? []).map((id) => courseTags.get(id)).filter(Boolean);
    return inferLevel(
      title,
      tags.find((t) => !/^(foundation|distance learning|certhe)$/i.test(t)),
    );
  };
  const factsOf = (page) => (page?.facts ?? []).filter((f) => f.value);
  const feesOf = (facts) => facts.filter((f) => /\bfees?\b/i.test(f.label));
  /** Live SEO, with the course name fixed where the live meta description names a different course. */
  const courseSeo = (slug, title, image, live) => {
    const head = livePages.get(liveSlugOf(slug))?.head ?? {};
    const parts = (head.title ?? '').split(' | ');
    const metaTitle = head.title
      ? [niceTitle(parts[0] ?? ''), ...parts.slice(1)].join(' | ')
      : `${title} | ${SITE_NAME}`;
    let description = head.description;
    const named = description?.match(/^Study (.+?) with Join University/i)?.[1];
    if (named && named.toLowerCase() !== title.toLowerCase()) {
      description = description.replace(named, title);
    }
    void live;
    return {
      metaTitle: clamp(metaTitle, 200),
      metaDescription: description ? clamp(description, 320) : undefined,
      canonicalUrl: `/course/${slug}`,
      ogImageUrl: image?.src ?? '/images/shared/graduate.webp',
      robotsIndex: !/noindex/i.test(head.robots ?? ''),
    };
  };

  const frontendCourseDocs = courses.map((course) => {
    const liveSlug = liveSlugOf(course.slug);
    const live = liveBySlug.get(liveSlug);
    const facts = factsOf(livePages.get(liveSlug));
    return plain({
      slug: course.slug,
      title: course.title,
      directoryTitle: course.directoryTitle,
      category: course.category,
      level: levelOf(live, course.title),
      image: course.image,
      heroImage: course.heroImage,
      description: course.description ?? summaryOf(course.tabs ?? []),
      duration: course.duration ?? durationOf(course.tabs ?? [], facts),
      facts,
      fees: feesOf(facts),
      highlights: course.highlights ?? [],
      curriculum: course.curriculum ?? [],
      tabs: course.tabs ?? [],
      directoryOrder: course.directoryOrder,
      featuredOrder: course.featuredOrder,
      liveUrl: live ? `${LIVE}/course/${liveSlug}/` : undefined,
      isPublished: true,
      seo: courseSeo(course.slug, course.title, course.image, live),
    });
  });

  // Live courses the frontend does not curate: full record from the live page, under the live slug.
  const curatedLiveSlugs = new Set(courses.map((course) => liveSlugOf(course.slug)));
  const categoryRank = new Map(categoryOrder.map((name, index) => [name, index]));
  const extraCourses = liveCourses
    .filter((live) => live.status === 'publish' && !curatedLiveSlugs.has(live.slug))
    .map((live) => {
      const page = livePages.get(live.slug);
      const title = niceTitle(decodeEntities(live.title.rendered));
      const facts = factsOf(page);
      const tabs = page?.tabs ?? [];
      const level = levelOf(live, title);
      const allTags = (live['course-tag'] ?? []).map((id) => courseTags.get(id)).filter(Boolean);
      if (tabs.length === 0) notes.push(`Live course "${live.slug}" has no parsable detail tabs`);
      return plain({
        slug: live.slug,
        title,
        category: guessCategory(title, allTags),
        level,
        description: summaryOf(tabs),
        duration: page ? durationOf(tabs, facts) : undefined,
        facts,
        fees: feesOf(facts),
        highlights: [],
        curriculum: [],
        tabs,
        liveUrl: live.link,
        isPublished: true,
        seo: courseSeo(live.slug, title, undefined, live),
      });
    })
    .sort(
      (a, b) =>
        (categoryRank.get(a.category) ?? 99) - (categoryRank.get(b.category) ?? 99) ||
        a.title.localeCompare(b.title),
    );
  const lastDirectoryOrder = Math.max(0, ...frontendCourseDocs.map((d) => d.directoryOrder ?? 0));
  extraCourses.forEach((doc, index) => {
    doc.directoryOrder = lastDirectoryOrder + index + 1;
  });
  const courseDocs = [...frontendCourseDocs, ...extraCourses];
  for (const doc of courseDocs) {
    if (!categoryOrder.includes(doc.category))
      throw new Error(`Unknown category ${doc.category} for ${doc.slug}`);
  }

  // ---------------------------------------------------------------------- blog
  const frontendPosts = new Map(
    c.blog.blogPosts.map((p) => [new URL(p.href).pathname.replace(/^\/|\/$/g, ''), p]),
  );
  const postHeads = await fetchHeads(posts.map((p) => p.link));
  const blogPosts = posts
    .filter((p) => p.status === 'publish')
    .map((p) => {
      const local = frontendPosts.get(p.slug);
      const media = p._embedded?.['wp:featuredmedia']?.[0];
      const terms = (p._embedded?.['wp:term'] ?? []).flat();
      const tags = terms.filter((t) => t.taxonomy === 'post_tag').map((t) => decodeEntities(t.name));
      const category = terms.find((t) => t.taxonomy === 'category')?.name;
      const head = postHeads.get(p.link) ?? {};
      const title = decodeEntities(p.title.rendered).trim();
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
        author: local?.author ?? 'Join University Team',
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
          robotsIndex: true,
        },
      });
    });
  // Frontend blog cards whose live article no longer exists: kept as drafts (title/image/date only) for the admin.
  for (const [slug, card] of frontendPosts) {
    if (blogPosts.some((p) => p.slug === slug)) continue;
    notes.push(`Blog card "${slug}" has no live article (404) - seeded as an empty draft`);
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

  // ---------------------------------------------------------------------- testimonials + gallery
  const testimonials = c.home.testimonials.reviews.map((review, index) => ({
    key: `google-${slugify(review.name)}`,
    name: review.name,
    initial: [...review.name.normalize('NFKD').replace(/[^A-Za-z]/g, '')][0]?.toUpperCase() ?? review.name[0],
    reviewedAt: review.date,
    text: review.text,
    rating: 5,
    avatarUrl: review.avatar,
    source: 'google',
    sourceUrl: siteConfig.googleReviews.url,
    order: index + 1,
    isPublished: true,
  }));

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
      src: `https://www.youtube.com/shorts/${video.youtubeId}`,
      youtubeId: video.youtubeId,
      poster: video.poster.src,
      alt: video.poster.alt,
      title: video.title,
      caption: video.caption,
      order: index + 1,
      isPublished: true,
    })),
  ];

  // ---------------------------------------------------------------------- pages (section JSON keyed by export name)
  const omit = (obj, keys) => Object.fromEntries(Object.entries(obj).filter(([k]) => !keys.includes(k)));
  const sectionsOf = (module, skip = []) =>
    omit(module, skip.concat(Object.keys(module).filter((k) => /Metadata$/.test(k))));

  const home = sectionsOf(c.home);
  home.testimonials = { ...omit(home.testimonials, ['reviews']), source: { collection: 'testimonials' } };
  home.lifeAtJu = {
    ...omit(home.lifeAtJu, ['photos']),
    source: { collection: 'gallery', album: 'life-at-ju' },
  };
  home.videoShorts = {
    ...omit(home.videoShorts, ['items']),
    source: { collection: 'gallery', album: 'video-shorts' },
  };
  home.featuredCoursesSection = c.courses.featuredCoursesSection;

  const pages = [
    { slug: 'home', title: 'Home', path: '/', sections: home },
    { slug: 'about-us', title: 'About Us', path: '/about-us', sections: sectionsOf(c['about-us']) },
    { slug: 'courses', title: 'Courses', path: '/courses', sections: { coursesPage: c.courses.coursesPage } },
    {
      slug: 'course-detail',
      title: 'Course detail template',
      path: '/course/[slug]',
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
    {
      slug: 'international-foundation-year-application',
      title: 'International Foundation Year Application',
      path: '/international-foundation-year-application',
      sections: sectionsOf(c['international-foundation-year-application']),
    },
    { slug: 'services', title: 'Services', path: '/services', sections: sectionsOf(c.services) },
    {
      slug: 'blog',
      title: 'Blog',
      path: '/blog',
      sections: { blogHero: c.blog.blogHero, blogIntro: c.blog.blogIntro },
    },
    { slug: 'career', title: 'Career', path: '/career', sections: sectionsOf(c.career) },
    { slug: 'contact', title: 'Contact', path: '/contact', sections: sectionsOf(c.contact) },
    {
      slug: 'privacy-policy',
      title: 'Privacy Policy',
      path: '/privacy-policy',
      sections: { legalDocument: c.legal.privacyPolicy },
    },
    {
      slug: 'cookies-policy',
      title: 'Cookies Policy',
      path: '/cookies-policy',
      sections: { legalDocument: c.legal.cookiesPolicy },
    },
    {
      slug: 'legal-disclaimer',
      title: 'Legal Disclaimer',
      path: '/legal-disclaimer',
      sections: { legalDocument: c.legal.legalDisclaimer },
    },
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

  // ---------------------------------------------------------------------- page SEO (every route)
  const defaultOg = '/images/shared/graduate.webp';
  const seoRow = ({
    path: pagePath,
    pageTitle,
    title,
    description,
    absolute = false,
    priority,
    image,
    ogType = 'website',
    robotsIndex = true,
    sitemapEnabled = true,
    changeFrequency = 'monthly',
  }) =>
    plain({
      pageSlug: pagePath,
      locale: 'en',
      pageTitle,
      metaTitle: clamp(absolute ? title : fullTitle(title), 200),
      metaDescription: description ? clamp(description, 320) : undefined,
      canonicalUrl: pagePath,
      robotsIndex,
      robotsFollow: true,
      ogTitle: clamp(title.replace(/ \| [^|]+$/, ''), 200),
      ogDescription: description ? clamp(description, 320) : undefined,
      ogImageUrl: image?.src ?? defaultOg,
      ogImageAlt: image?.alt || siteConfig.name,
      ogType,
      twitterCard: 'summary_large_image',
      sitemapEnabled,
      sitemapPriority: priority,
      sitemapChangeFrequency: changeFrequency,
      isActive: true,
    });

  // Static routes: the live page's <title>/<meta description> where the live page exists, else the frontend's.
  const legal = c.legal;
  const STATIC_PAGES = [
    { path: '/', pageTitle: 'Home', fe: c.home.homeMetadata, absolute: true, priority: 1, live: '/' },
    {
      path: '/about-us',
      pageTitle: 'About Us',
      fe: c['about-us'].aboutMetadata,
      priority: 0.8,
      live: '/about/',
    },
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
    {
      path: '/international-foundation-year-application',
      pageTitle: 'International Foundation Year Application',
      fe: c['international-foundation-year-application'].ifyApplicationMetadata,
      priority: 0.6,
      live: '/international-foundation-year-application/',
      image: c['international-foundation-year-application'].ifyApplicationHero.image,
    },
    {
      path: '/services',
      pageTitle: 'Services',
      fe: c.services.servicesMetadata,
      priority: 0.8,
      live: '/services/',
    },
    {
      path: '/blog',
      pageTitle: 'Blog',
      fe: c.blog.blogMetadata,
      priority: 0.6,
      live: '/blog/',
      changeFrequency: 'weekly',
    },
    {
      path: '/career',
      pageTitle: 'Career',
      fe: c.career.careerMetadata,
      absolute: true,
      priority: 0.5,
      live: '/career/',
    },
    {
      path: '/contact',
      pageTitle: 'Contact',
      fe: c.contact.contactMetadata,
      priority: 0.7,
      live: '/contact/',
    },
    {
      path: '/privacy-policy',
      pageTitle: 'Privacy Policy',
      fe: legal.privacyPolicy.metadata,
      absolute: true,
      priority: 0.3,
      live: '/privacy-policy/',
      changeFrequency: 'yearly',
    },
    {
      path: '/cookies-policy',
      pageTitle: 'Cookies Policy',
      fe: legal.cookiesPolicy.metadata,
      absolute: true,
      priority: 0.3,
      live: '/cookies-policy/',
      changeFrequency: 'yearly',
    },
    {
      path: '/legal-disclaimer',
      pageTitle: 'Legal Disclaimer',
      fe: legal.legalDisclaimer.metadata,
      absolute: true,
      priority: 0.3,
      live: '/legal-disclaimer/',
      changeFrequency: 'yearly',
    },
  ];
  const staticHeads = await fetchHeads(STATIC_PAGES.map((page) => `${LIVE}${page.live}`));
  // Live descriptions that only repeat the brand ("Join University") or are a few words are not useful.
  const usefulDescription = (text) =>
    Boolean(text) && text.length >= 60 && !/^Join University\s*$/i.test(text);
  const hasLiveHead = (page) => {
    const head = staticHeads.get(`${LIVE}${page.live}`);
    return Boolean(head?.title && head.description);
  };
  const LEGAL_DESCRIPTIONS = {
    '/privacy-policy':
      'How Join University collects, uses and protects your personal data when you use our free student recruitment and university application support services. Effective 17 February 2026.',
    '/cookies-policy':
      'How Join University uses cookies and similar technologies on its website, and how you can manage your cookie preferences. Last updated 18 February 2026.',
  };
  const staticSeo = STATIC_PAGES.map((page) => {
    const useLive = hasLiveHead(page);
    const head = staticHeads.get(`${LIVE}${page.live}`) ?? {};
    return seoRow({
      path: page.path,
      pageTitle: page.pageTitle,
      title: useLive ? head.title : page.fe.title,
      description:
        LEGAL_DESCRIPTIONS[page.path] ??
        (useLive && usefulDescription(head.description)
          ? head.description
          : usefulDescription(page.fe.description)
            ? page.fe.description
            : (head.description ?? page.fe.description)),
      absolute: useLive || page.absolute,
      priority: page.priority,
      image: page.image,
      changeFrequency: page.changeFrequency,
      robotsIndex: useLive ? !/noindex/i.test(head.robots ?? '') : true,
    });
  });
  notes.push(
    `Static page SEO: ${STATIC_PAGES.filter(hasLiveHead).length}/${STATIC_PAGES.length} taken from the live <head>, the rest from the frontend`,
  );

  const courseSeoRows = courseDocs.map((doc) => {
    const row = seoRow({
      path: `/course/${doc.slug}`,
      pageTitle: doc.title,
      title: doc.seo.metaTitle,
      description:
        doc.seo.metaDescription ??
        doc.description ??
        `${doc.title} — ${doc.category}. Free, expert guidance from ${siteConfig.name} to choose the right course and apply with confidence.`,
      absolute: true,
      priority: 0.7,
      image: doc.image,
      robotsIndex: doc.seo.robotsIndex,
    });
    row.ogTitle = clamp(doc.title, 200);
    doc.seo.metaDescription ??= row.metaDescription;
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
        robotsIndex: post.seo.robotsIndex,
      });
      row.ogTitle = clamp(post.title, 200);
      return row;
    });

  const categorySeoRows = courseCategories.map((category) => {
    const count = courseDocs.filter((doc) => doc.category === category.name).length;
    const description = `Explore ${count} ${category.name} course${count === 1 ? '' : 's'} at UK universities and colleges. ${siteConfig.name} offers free, expert guidance to choose the right course and apply with confidence.`;
    const row = seoRow({
      path: `/courses/category/${category.slug}`,
      pageTitle: `${category.name} Courses`,
      title: `${category.name} Courses`,
      description,
      priority: 0.5,
      sitemapEnabled: false,
    });
    category.description ??= description;
    category.seo = {
      metaTitle: row.metaTitle,
      metaDescription: row.metaDescription,
      canonicalUrl: row.canonicalUrl,
      ogImageUrl: row.ogImageUrl,
      robotsIndex: true,
    };
    return row;
  });

  const pageSeo = [...staticSeo, ...courseSeoRows, ...categorySeoRows, ...blogSeoRows];

  console.log(`Writing ${outDir}`);
  writeJson('site-settings.json', settings);
  writeJson('navigation.json', navigation);
  writeJson('course-categories.json', plain(courseCategories));
  writeJson('courses.json', courseDocs);
  writeJson('blog-posts.json', blogPosts);
  writeJson('pages.json', pages);
  writeJson('page-seo.json', pageSeo);
  writeJson('testimonials.json', testimonials);
  writeJson('gallery.json', gallery);
  const withoutLive = courseDocs.filter((d) => !d.liveUrl).map((d) => d.slug);
  if (withoutLive.length)
    notes.push(`Courses with no live page under the same slug: ${withoutLive.join(', ')}`);
  const withoutTabs = courseDocs.filter((d) => d.tabs.length === 0).map((d) => d.slug);
  if (withoutTabs.length) notes.push(`Courses without imported detail tabs: ${withoutTabs.join(', ')}`);
  notes.push(
    `Live site has ${liveCourses.length} course pages; seeded ${courseDocs.length} courses (${frontendCourseDocs.length} curated by the frontend + ${extraCourses.length} live-only).`,
  );
  for (const note of notes) console.log(`  note: ${note}`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
