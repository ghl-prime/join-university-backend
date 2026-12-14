/**
 * Replaces the blog with the posts published on the live WordPress site (https://joinuniversity.org.uk/blog/).
 *
 *   npm run blog:sync-live                       # fetch, download images, write the database and the seed file
 *   npm run blog:sync-live -- --dry-run          # everything except the database write
 *   npm run blog:sync-live -- --frontend=PATH    # frontend folder for the images (default ../Ju-Frontend)
 *
 * For every published post it takes the title, body, excerpt, date, tags, featured image and the live page's
 * <title>/<meta description>. Images (featured and in the body) are downloaded into the frontend's
 * `public/images/legacy/YYYY/MM/` (the WordPress upload folders) and the posts point at those copies. Bodies are
 * cleaned: Elementor-built posts are rebuilt from their widgets in the order the live page shows them (sidebar,
 * table of contents, related-post grid and placeholder text dropped); links to the live site become site paths.
 * Posts in the database that are not on the live site are deleted.
 */
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import render from 'dom-serializer';
import { type Element, isTag } from 'domhandler';
import { DomUtils, parseDocument } from 'htmlparser2';
import mongoose from 'mongoose';
import { z } from 'zod';

import { loadEnvFile } from '@/config/load-env-file.js';
import { ensureSrvResolution } from '@/config/srv-dns.js';
import { prepareBlogPost } from '@/modules/blog/blog.content.js';
import { Blog } from '@/modules/blog/blog.model.js';
import { blogImportFields } from '@/modules/blog/blog.schema.js';

loadEnvFile();

const LIVE = 'https://joinuniversity.org.uk';
const OWN_SITE = /^https?:\/\/(www\.)?joinuniversity\.org\.uk/i;
const UPLOADS = /^https?:\/\/(www\.)?joinuniversity\.org\.uk\/wp-content\/uploads\/(.+)$/i;
const USER_AGENT = 'Mozilla/5.0 (compatible; JU-blog-sync/1.0)';
const AUTHOR = 'Join University Team';
/** Body images: the largest WordPress size up to this width. Featured images: up to FEATURED_MAX. */
const BODY_MAX = 1600;
const FEATURED_MAX = 2048;
/** Class names kept in post bodies (the frontend styles these); every other class is removed. */
const KEEP_CLASS =
  /^(wp-block-table|wp-block-image|octopi-cta(__heading|__text|__body|__action|__button)?|faq-(item|q|a))$/;

const args = new Map(
  process.argv.slice(2).map((arg) => {
    const [key, value] = arg.replace(/^--/, '').split('=');
    return [key, value ?? 'true'] as const;
  }),
);
const dryRun = args.has('dry-run');
const frontendPublic = path.resolve(process.cwd(), args.get('frontend') ?? '../Ju-Frontend', 'public');
const seedFile = path.resolve(process.cwd(), 'seed', 'data', 'blog-posts.json');

const log = (message: string) => {
  process.stdout.write(`${message}\n`);
};
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// ------------------------------------------------------------------------------------------------- fetching

async function fetchWithRetry(url: string): Promise<Response> {
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(url, { headers: { 'user-agent': USER_AGENT } });
      if (res.ok) return res;
      if (res.status < 500 || attempt >= 3) throw new Error(`${res.status} ${url}`);
    } catch (error) {
      if (attempt >= 3) throw error;
    }
    await sleep(1000 * attempt);
  }
}

const fetchText = async (url: string) => (await fetchWithRetry(url)).text();

const sizeSchema = z.object({ source_url: z.string(), width: z.number().optional() });
const wpPostSchema = z.object({
  slug: z.string(),
  link: z.string(),
  date_gmt: z.string(),
  status: z.string(),
  title: z.object({ rendered: z.string() }),
  excerpt: z.object({ rendered: z.string() }),
  content: z.object({ rendered: z.string() }),
  _embedded: z
    .object({
      'wp:featuredmedia': z
        .array(
          z.object({
            source_url: z.string().optional(),
            alt_text: z.string().optional(),
            media_details: z
              .object({ width: z.number().optional(), sizes: z.record(z.string(), sizeSchema).optional() })
              .optional(),
          }),
        )
        .optional(),
      'wp:term': z.array(z.array(z.object({ taxonomy: z.string(), name: z.string() }))).optional(),
    })
    .optional(),
});
type WpPost = z.infer<typeof wpPostSchema>;

async function fetchLivePosts(): Promise<WpPost[]> {
  const posts: WpPost[] = [];
  for (let page = 1; ; page++) {
    const url = `${LIVE}/wp-json/wp/v2/posts?per_page=100&page=${page}&status=publish&_embed=wp:featuredmedia,wp:term`;
    const res = await fetchWithRetry(url);
    posts.push(...z.array(wpPostSchema).parse(await res.json()));
    const pages = Number(res.headers.get('x-wp-totalpages') ?? 1);
    if (page >= pages) break;
  }
  return posts.filter((p) => p.status === 'publish');
}

// ------------------------------------------------------------------------------------------------- helpers

/** Text of an HTML fragment, entities decoded. */
const textOf = (html: string) => DomUtils.textContent(parseDocument(html)).replace(/\s+/g, ' ').trim();
const escapeHtml = (text: string) =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const clamp = (text: string, max: number) =>
  text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;

const elementChildren = (node: Element) => node.children.filter(isTag);

/** `<title>` and `<meta name="description">` of a live page. */
function headOf(html: string) {
  const head = parseDocument(html.slice(0, html.indexOf('</head>') + 7));
  const title = DomUtils.findOne((e) => e.name === 'title', head.children);
  const description = DomUtils.findOne(
    (e) => e.name === 'meta' && e.attribs.name === 'description',
    head.children,
  );
  return {
    title: title ? DomUtils.textContent(title).trim() : undefined,
    description: description?.attribs.content?.trim() || undefined,
  };
}

/**
 * Elementor lays a post out with CSS `order` (a heading is often after its text in the markup but shown first).
 * Returns element id -> order from the page's desktop rules (rules inside @media are ignored).
 */
function elementorOrder(css: string): Map<string, number> {
  let flat = css;
  for (let at = flat.indexOf('@media'); at !== -1; at = flat.indexOf('@media', at)) {
    const open = flat.indexOf('{', at);
    if (open === -1) break;
    let depth = 0;
    let end = open;
    for (; end < flat.length; end++) {
      if (flat[end] === '{') depth++;
      else if (flat[end] === '}' && --depth === 0) break;
    }
    flat = flat.slice(0, at) + flat.slice(end + 1);
  }
  const order = new Map<string, number>();
  for (const m of flat.matchAll(
    /\.elementor-element-([0-9a-f]+)(?:\.[\w-]+)*\s*\{[^}]*?--order:\s*(-?\d+)/g,
  )) {
    if (m[1] && m[2]) order.set(m[1], Number(m[2]));
  }
  return order;
}

async function pageCss(html: string): Promise<string> {
  const inline = [...html.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map((m) => m[1]).join('\n');
  // Elementor may also print a post's CSS to a file instead of inline.
  const files = [
    ...html.matchAll(/<link[^>]+href=['"]([^'"]+\/elementor\/css\/post-\d+\.css[^'"]*)['"]/g),
  ].map((m) => (m[1] ?? '').replace(/&#038;|&amp;/g, '&'));
  const linked = await Promise.all(files.map((href) => fetchText(href).catch(() => '')));
  return [inline, ...linked].join('\n');
}

// ------------------------------------------------------------------------------------------------- Elementor

const META_LIST = /^(admin|join university( team| uk)?)?\s*[a-z]+ \d{1,2}, \d{4}$/i;

/** Rebuilds an Elementor post body as plain article HTML, in the order the live page shows it. */
function elementorToHtml(html: string, order: Map<string, number>, faq: { json?: string }): string {
  const doc = parseDocument(html);
  const root = DomUtils.findOne((e) => 'data-elementor-type' in e.attribs, doc.children);
  if (!root) return html;
  const isElement = (e: Element) => /\belementor-element\b/.test(e.attribs.class ?? '');
  const kids = (el: Element) => {
    const found: Element[] = [];
    const visit = (node: Element) => {
      for (const child of elementChildren(node)) {
        if (isElement(child)) found.push(child);
        else visit(child);
      }
    };
    visit(el);
    return found
      .map((e, i) => ({ e, i, o: order.get(e.attribs['data-id'] ?? '') ?? 0 }))
      .sort((a, b) => a.o - b.o || a.i - b.i)
      .map((x) => x.e);
  };
  const out: string[] = [];
  const widgetIn = (el: Element, pattern: RegExp) =>
    DomUtils.findOne((e) => pattern.test(e.attribs['data-widget_type'] ?? ''), el.children) !== null;
  const contentOf = (el: Element) => {
    const box = DomUtils.findOne(
      (e) => /\belementor-widget-container\b/.test(e.attribs.class ?? ''),
      el.children,
    );
    return (box ?? el).children.map((c) => render(c, { encodeEntities: 'utf8' })).join('');
  };

  const emit = (el: Element) => {
    const widget = el.attribs['data-widget_type']?.split('.')[0];
    if (!widget) {
      // The sticky sidebar (table of contents, "Recent Blog Posts", placeholder text) is not part of the article.
      if (
        /\belementor-hidden-mobile\b/.test(el.attribs.class ?? '') &&
        widgetIn(el, /table-of-contents|loop-grid/)
      )
        return;
      kids(el).forEach(emit);
      return;
    }
    switch (widget) {
      case 'heading': {
        const h = DomUtils.findOne((e) => /^h[1-6]$/.test(e.name), el.children);
        // The page title is shown above the article, so the Elementor title heading is dropped.
        if (!h || h.name === 'h1' || !DomUtils.textContent(h).trim()) return;
        out.push(
          `<${h.name}>${h.children.map((c) => render(c, { encodeEntities: 'utf8' })).join('')}</${h.name}>`,
        );
        return;
      }
      case 'text-editor': {
        const body = contentOf(el);
        if (/lorem ipsum/i.test(body) || !textOf(body)) return;
        out.push(body);
        return;
      }
      case 'image': {
        const img = DomUtils.findOne((e) => e.name === 'img', el.children);
        if (img) out.push(`<figure>${render(img, { encodeEntities: 'utf8' })}</figure>`);
        return;
      }
      case 'icon-list': {
        const items = DomUtils.findAll(
          (e) => /\belementor-icon-list-text\b/.test(e.attribs.class ?? ''),
          el.children,
        )
          .map((e) => DomUtils.textContent(e).replace(/\s+/g, ' ').trim())
          .filter(Boolean);
        // The author/date line under the title is shown by the site itself.
        if (!items.length || items.every((t) => META_LIST.test(t)) || META_LIST.test(items.join(' '))) return;
        out.push(`<ul>${items.map((t) => `<li>${escapeHtml(t)}</li>`).join('')}</ul>`);
        return;
      }
      case 'html': {
        const json = /<script[^>]*application\/ld\+json[^>]*>([\s\S]*?)<\/script>/i.exec(contentOf(el))?.[1];
        if (json && /FAQPage/.test(json)) faq.json = json.trim();
        return;
      }
      default:
        // button, table-of-contents, loop-grid (related posts) …
        return;
    }
  };
  kids(root).forEach(emit);
  return out.join('\n');
}

// ------------------------------------------------------------------------------------------------- images

const downloaded = new Map<string, string>();

/** Live upload URL -> local `/images/legacy/...` path (downloaded once). Other URLs are kept as they are. */
async function localImage(url: string): Promise<string> {
  const match = UPLOADS.exec(url.split('?')[0] ?? url);
  if (!match) return url;
  const relative = decodeURIComponent(match[2] ?? '');
  const local = `/images/legacy/${relative}`;
  if (downloaded.has(url)) return local;
  const target = path.join(frontendPublic, 'images', 'legacy', ...relative.split('/'));
  if (!existsSync(target)) {
    mkdirSync(path.dirname(target), { recursive: true });
    const res = await fetchWithRetry(url);
    writeFileSync(target, Buffer.from(await res.arrayBuffer()));
  }
  downloaded.set(url, local);
  return local;
}

/** The largest candidate of an <img> up to `max` px wide (srcset first), else its src. */
function bestSource(img: Element, max: number): string | undefined {
  const src = [img.attribs['data-src'], img.attribs.src].find((s) => s && !s.startsWith('data:'));
  const set: { url: string; width: number }[] = [];
  for (const part of (img.attribs.srcset ?? img.attribs['data-srcset'] ?? '').split(',')) {
    const [url, width] = part.trim().split(/\s+/);
    if (url && width?.endsWith('w')) set.push({ url, width: Number.parseInt(width, 10) });
  }
  set.sort((a, b) => b.width - a.width);
  return (set.find((c) => c.width <= max) ?? set.at(-1))?.url ?? src;
}

function featuredImage(post: WpPost) {
  const media = post._embedded?.['wp:featuredmedia']?.[0];
  if (!media?.source_url) return undefined;
  const sizes = Object.values(media.media_details?.sizes ?? {})
    .filter((s) => s.width)
    .sort((a, b) => (b.width ?? 0) - (a.width ?? 0));
  const best = sizes.find((s) => (s.width ?? 0) <= FEATURED_MAX)?.source_url ?? media.source_url;
  return { url: best, alt: textOf(media.alt_text ?? '') };
}

// ------------------------------------------------------------------------------------------------- body clean-up

async function cleanBody(html: string): Promise<string> {
  const doc = parseDocument(html);
  const all = DomUtils.findAll(() => true, doc.children);
  for (const el of all) {
    // Decorative CTA sparkles and empty icon tags.
    if (/\boctopi-cta__fx\b/.test(el.attribs.class ?? '')) {
      DomUtils.removeElement(el);
      continue;
    }
    if (el.attribs.class !== undefined) {
      const keep = el.attribs.class.split(/\s+/).filter((c) => KEEP_CLASS.test(c));
      if (keep.length) el.attribs.class = keep.join(' ');
      else delete el.attribs.class;
    }
    if (el.name === 'img') {
      const source = bestSource(el, BODY_MAX);
      el.attribs = Object.fromEntries(
        Object.entries(el.attribs).filter(([attr]) => attr === 'alt' || attr === 'title'),
      );
      if (source) el.attribs.src = await localImage(source);
      el.attribs.loading = 'lazy';
    }
    if (
      el.name === 'a' &&
      el.attribs.href &&
      OWN_SITE.test(el.attribs.href) &&
      !UPLOADS.test(el.attribs.href)
    ) {
      const url = new URL(el.attribs.href);
      el.attribs.href = (url.pathname.replace(/\/+$/, '') || '/') + url.search + url.hash;
      delete el.attribs.target;
      delete el.attribs.rel;
    }
    // Inline styles are dropped by the sanitiser anyway; a <span> left with nothing on it is unwrapped.
    delete el.attribs.style;
    if (el.name === 'span' && Object.keys(el.attribs).length === 0) {
      for (const child of [...el.children]) DomUtils.prepend(el, child);
      DomUtils.removeElement(el);
    }
  }
  return render(doc, { encodeEntities: 'utf8' })
    .replace(/(?:<br\s*\/?>\s*)+(<\/(?:p|div|li|td|th)>)/gi, '$1')
    .replace(/(?:<br\s*\/?>\s*){3,}/gi, '<br><br>')
    .replace(/<(p|div|span)>(?:\s|&nbsp;|\u00a0)*<\/\1>/gi, '')
    .replace(/<(p|div|span)>(?:\s|&nbsp;|\u00a0)*<\/\1>/gi, '')
    .replace(/\n[\t \n]*/g, '\n')
    .trim();
}

// ------------------------------------------------------------------------------------------------- main

async function buildPost(post: WpPost) {
  const title = textOf(post.title.rendered);
  const page = await fetchText(post.link);
  const head = headOf(page);
  const raw = post.content.rendered;
  const faq: { json?: string } = {};
  const elementor = /data-elementor-type=/.test(raw);
  const body = elementor ? elementorToHtml(raw, elementorOrder(await pageCss(page)), faq) : raw;
  if (!faq.json) {
    const json = /<script[^>]*application\/ld\+json[^>]*>([\s\S]*?)<\/script>/i.exec(raw)?.[1];
    if (json && /FAQPage/.test(json)) faq.json = json.trim();
  }
  const content = await cleanBody(body);

  const featured = featuredImage(post);
  const coverImage = featured
    ? { src: await localImage(featured.url), alt: featured.alt || title }
    : undefined;
  const terms = (post._embedded?.['wp:term'] ?? []).flat();
  const tags = [...new Set(terms.filter((t) => t.taxonomy === 'post_tag').map((t) => textOf(t.name)))].slice(
    0,
    30,
  );
  const category = terms.find((t) => t.taxonomy === 'category')?.name;
  const excerpt = clamp(textOf(post.excerpt.rendered).replace(/\s*\[(…|&hellip;|\.\.\.)\]\s*$/, '…'), 600);

  const doc = blogImportFields.parse(
    prepareBlogPost({
      slug: post.slug,
      title,
      excerpt: excerpt || undefined,
      content,
      coverImage,
      author: AUTHOR,
      category: category ? textOf(category) : undefined,
      tags,
      status: 'published' as const,
      publishedAt: new Date(`${post.date_gmt}Z`),
      source: 'wordpress' as const,
      legacyUrl: post.link,
      faqJsonLd: faq.json,
      seo: {
        metaTitle: head.title ? clamp(head.title, 200) : undefined,
        metaDescription: head.description ? clamp(head.description, 320) : undefined,
        canonicalUrl: `/${post.slug}`,
        ogImageUrl: coverImage?.src,
        robotsIndex: true,
      },
    }),
  );
  return { ...doc, readingMinutes: prepareBlogPost({ content }).readingMinutes ?? 1, elementor };
}

const main = async () => {
  log(`Live posts from ${LIVE}`);
  const live = await fetchLivePosts();
  log(`  ${live.length} published posts`);
  if (!existsSync(frontendPublic)) throw new Error(`Frontend public folder not found: ${frontendPublic}`);

  const docs: Awaited<ReturnType<typeof buildPost>>[] = [];
  for (const [i, post] of live.entries()) {
    const doc = await buildPost(post);
    docs.push(doc);
    log(`  ${String(i + 1).padStart(2)}/${live.length} ${doc.elementor ? '[elementor] ' : ''}${doc.slug}`);
    await sleep(250);
  }
  log(`  ${downloaded.size} images in ${path.join(frontendPublic, 'images', 'legacy')}`);

  const records = docs.map(({ elementor: _elementor, ...doc }) => doc);
  writeFileSync(seedFile, `${JSON.stringify(records, null, 2)}\n`);
  log(`Seed file written: ${seedFile}`);
  if (dryRun) {
    log('Dry run: database not changed.');
    return;
  }

  const env = z
    .object({ DATABASE_URI: z.string().min(1, 'DATABASE_URI is required'), DB_NAME: z.string().optional() })
    .parse(process.env);
  await ensureSrvResolution(env.DATABASE_URI, process.env.DNS_FALLBACK_SERVERS);
  await mongoose.connect(env.DATABASE_URI, {
    ...(env.DB_NAME ? { dbName: env.DB_NAME } : {}),
    serverSelectionTimeoutMS: 15_000,
  });
  try {
    const slugs = records.map((r) => r.slug);
    const { deletedCount } = await Blog.deleteMany({ slug: { $nin: slugs } });
    log(`Removed ${deletedCount} posts that are not on the live site`);
    for (const record of records) {
      await Blog.updateOne(
        { slug: record.slug },
        {
          $set: { ...record, locallyEdited: false },
          $unset: { externalSlug: '', externalUpdated: '', ...(record.faqJsonLd ? {} : { faqJsonLd: '' }) },
        },
        { upsert: true },
      );
    }
    log(`Saved ${records.length} posts`);
  } finally {
    await mongoose.disconnect();
  }
};

main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`);
  process.exit(1);
});
