/**
 * Loads the SEO collected from the live site (`node scripts/seo-live-collect.mjs` → seed/seo-live/seo-live.json) into the
 * database:
 *   npm run seo:import -- --dry     report only (which live URL maps to which page, what is skipped)
 *   npm run seo:import              apply
 *
 * - Every image the live tags use is copied into the media library, folder "seo-images", so admins can see and
 *   replace it; SEO rows then point at `/uploads/<file>`.
 * - Rows are matched by path (see `mapPath`); title, description, keywords, robots, canonical, Open Graph, Twitter
 *   and JSON-LD are replaced. Sitemap settings, locale and the page title are kept as they are in the database.
 * - Live pages whose SEO is a "Page Not Found" template, and pages this site does not have, are skipped and listed.
 * Safe to run again: images already imported are reused.
 */
import { readFile } from 'node:fs/promises';
import path from 'node:path';

import mongoose from 'mongoose';
import sharp from 'sharp';
import { z } from 'zod';

import { loadEnvFile } from '@/config/load-env-file.js';
import { ensureSrvResolution } from '@/config/srv-dns.js';
import { Folder, Upload } from '@/modules/media/media.model.js';
import { PageSeo } from '@/modules/page-seo/page-seo.model.js';
import { storage } from '@/services/storage/storage.js';

loadEnvFile();

type Json = Record<string, unknown>;
const dry = process.argv.includes('--dry');
const DIR = path.resolve(process.cwd(), 'seed', 'seo-live');
const FOLDER = 'seo-images';

type Live = {
  url: string;
  error?: string;
  title?: string;
  description?: string;
  keywords?: string;
  robots?: string;
  og?: Record<string, string | string[]>;
  twitter?: Record<string, string>;
  jsonLd?: unknown[];
};

/** Live address → this site's path, or null when this site has no such page. */
const RENAMED: Record<string, string> = {
  '/about': '/about-us',
  '/medical-foundation-programme': '/medical-foundation',
  // Courses whose slug differs between the live site and this one (matched by title).
  '/course/accounting-and-finance': '/course/foundation-degree-business-and-innovation-fda',
  '/course/ba-hons-fashion-management-marketing': '/course/ba-hons-fashion-management-and-marketing',
  '/course/bmus-hons-music-production-sound-engineering': '/course/bmus-hons-music-production-and-sound-engineering',
  '/course/hnd-in-construction-management-for-england-construction-design-and-build-technician': '/course/hnd-construction-management',
  '/course/hnd-in-digital-technologies-for-england-cyber-security': '/course/hnd-digital-technologies-cyber-security',
};
const NOT_HERE = new Set(['/apply', '/courses-subject-details', '/medical-foundation-application', '/course']);
const STATIC = new Set([
  '/', '/courses', '/international-foundation-year', '/international-foundation-year-application', '/services',
  '/legal-disclaimer', '/cookies-policy', '/contact', '/career', '/blog',
]);

type Kind = 'page' | 'course' | 'post';
function mapPath(liveUrl: string, known: Set<string>): { path: string; kind: Kind } | null {
  const raw = new URL(liveUrl).pathname.replace(/\/+$/, '') || '/';
  if (NOT_HERE.has(raw)) return null;
  if (RENAMED[raw]) return { path: RENAMED[raw], kind: raw.startsWith('/course/') ? 'course' : 'page' };
  if (raw === '/' || STATIC.has(raw)) return { path: raw, kind: 'page' };
  if (raw.startsWith('/course/')) return { path: raw, kind: 'course' };
  const post = `/blog${raw}`;
  if (known.has(post) || raw.split('/').length === 2) return { path: post, kind: 'post' };
  return null;
}

const asString = (v: unknown) => (Array.isArray(v) ? String(v[0] ?? '') : v === undefined ? '' : String(v));

/** Rewrites live addresses inside a JSON-LD block: page URLs → this site's paths, images → the imported `/uploads` files. */
function rewriteSchema(node: unknown, rewrite: (url: string) => string): unknown {
  if (typeof node === 'string') return /^https?:\/\//.test(node) ? rewrite(node) : node;
  if (Array.isArray(node)) return node.map((n) => rewriteSchema(n, rewrite));
  if (node && typeof node === 'object') {
    return Object.fromEntries(Object.entries(node).map(([k, v]) => [k, rewriteSchema(v, rewrite)]));
  }
  return node;
}

/** Stores one image in the media library (folder "seo-images") and returns its `/uploads/...` path. */
async function importImage(buffer: Buffer, name: string, filename: string): Promise<string> {
  const meta: { width?: number; height?: number } = await sharp(buffer).metadata().catch(() => ({}));
  const mimetype =
    { webp: 'image/webp', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', svg: 'image/svg+xml', avif: 'image/avif' }[
      path.extname(name).slice(1).toLowerCase()
    ] ?? 'application/octet-stream';
  const stored = await storage.put({ buffer, filename, mimetype }).catch(async (e: NodeJS.ErrnoException) => {
    if (e.code === 'EEXIST') return { key: filename, url: `/uploads/${filename}` };
    throw e;
  });
  await Upload.create({
    filename,
    originalName: name,
    url: stored.url,
    mimetype,
    size: buffer.length,
    width: meta.width,
    height: meta.height,
    originalSize: buffer.length,
    originalMimetype: mimetype,
    alt: '',
    folder: FOLDER,
    storageDriver: storage.name,
    storageKey: stored.key,
  });
  return stored.url;
}

async function main() {
  const env = z.object({ DATABASE_URI: z.string().min(1), DB_NAME: z.string().optional() }).parse(process.env);
  await ensureSrvResolution(env.DATABASE_URI, process.env.DNS_FALLBACK_SERVERS);
  await mongoose.connect(env.DATABASE_URI, { ...(env.DB_NAME ? { dbName: env.DB_NAME } : {}), serverSelectionTimeoutMS: 15_000 });
  console.log(`Connected to "${mongoose.connection.name}"${dry ? ' (dry run)' : ''}`);

  const data = JSON.parse(await readFile(path.join(DIR, 'seo-live.json'), 'utf8')) as {
    origin: string;
    images: Record<string, string>;
    pages: Live[];
  };
  const known = new Set((await PageSeo.find({ locale: 'en' }).select('pageSlug').lean()).map((r) => r.pageSlug));

  // ---- 1. images → media library (folder "seo-images")
  const uploaded = new Map<string, string>(); // live image url → /uploads/<file>
  if (!dry) {
    await Folder.updateOne({ path: FOLDER }, { $setOnInsert: { path: FOLDER, name: FOLDER, parent: '' } }, { upsert: true });
  }
  let added = 0;
  let reused = 0;
  for (const [liveUrl, name] of Object.entries(data.images)) {
    const filename = `seo-${name}`.replace(/[^\w.-]+/g, '-');
    const existing = await Upload.findOne({ filename, folder: FOLDER }).lean();
    if (existing) {
      uploaded.set(liveUrl, `/uploads/${existing.filename}`);
      reused++;
      continue;
    }
    if (dry) {
      uploaded.set(liveUrl, `/uploads/${filename}`);
      added++;
      continue;
    }
    const url = await importImage(await readFile(path.join(DIR, 'images', name)), name, filename);
    uploaded.set(liveUrl, url);
    added++;
  }
  console.log(`Images: ${added} added to "${FOLDER}", ${reused} already there`);

  // ---- 2. match live pages to ours
  const pathOf = new Map<string, string>(); // live url (no trailing slash) → our path, for rewriting links in schema
  const rows: { live: Live; path: string; kind: Kind }[] = [];
  const skipped: string[] = [];
  for (const live of data.pages) {
    if (live.error) { skipped.push(`${live.url}  (fetch failed: ${live.error})`); continue; }
    if (/page not found|404/i.test(live.title ?? '')) { skipped.push(`${live.url}  ("Page Not Found" SEO on the live site)`); continue; }
    const hit = mapPath(live.url, known);
    if (!hit) { skipped.push(`${live.url}  (no matching page here)`); continue; }
    if (!known.has(hit.path)) { skipped.push(`${live.url}  → ${hit.path} (we have no SEO row/page for it)`); continue; }
    rows.push({ live, ...hit });
    pathOf.set(live.url.replace(/\/+$/, ''), hit.path);
  }

  const rewrite = (url: string): string => {
    if (uploaded.has(url)) return uploaded.get(url)!;
    const clean = url.replace(/\/+$/, '').replace(/#.*$/, '');
    const hash = url.includes('#') ? url.slice(url.indexOf('#')) : '';
    if (pathOf.has(clean)) return `${data.origin}${pathOf.get(clean) === '/' ? '' : pathOf.get(clean)}${hash}`;
    return url;
  };

  // ---- 3. update SEO rows
  let updated = 0;
  for (const { live, path: pagePath, kind } of rows) {
    const og = live.og ?? {};
    const tw = live.twitter ?? {};
    const robots = live.robots ?? '';
    const img = (u: unknown) => (typeof u === 'string' ? uploaded.get(u) : undefined);
    const set: Json = {
      metaTitle: live.title,
      ...(live.description ? { metaDescription: live.description } : {}),
      ...(live.keywords ? { metaKeywords: live.keywords } : {}),
      canonicalUrl: pagePath,
      robotsIndex: !/noindex/i.test(robots),
      robotsFollow: !/nofollow/i.test(robots),
      ogTitle: asString(og.title) || live.title,
      ogDescription: asString(og.description) || live.description,
      ogType: kind === 'post' ? 'article' : 'website',
      twitterCard: tw.card === 'summary' ? 'summary' : 'summary_large_image',
      twitterTitle: tw.title || asString(og.title) || live.title,
      twitterDescription: tw.description || asString(og.description) || live.description,
      jsonLd: (live.jsonLd ?? []).map((b) => rewriteSchema(b, rewrite)),
    };
    const ogImage = img(og.image);
    if (ogImage) { set.ogImageUrl = ogImage; set.ogImageAlt = asString(og['image:alt']) || live.title; }
    const twImage = img(tw.image) ?? ogImage;
    if (twImage) set.twitterImageUrl = twImage;
    for (const k of Object.keys(set)) if (set[k] === undefined || set[k] === '') delete set[k];
    console.log(`  ${dry ? '~' : '+'} ${pagePath.padEnd(70)} ← ${live.url.replace(data.origin, '')}${ogImage ? '  [og image]' : ''}`);
    if (!dry) await PageSeo.updateOne({ pageSlug: pagePath, locale: 'en' }, { $set: set });
    updated++;
  }

  // ---- 4. rows (not on the live sitemap) whose image still points at the live site: fetch those too
  const leftovers = await PageSeo.find({ $or: [{ ogImageUrl: /^https?:\/\/(www\.)?londonlanguageclub\.co\.uk\// }, { twitterImageUrl: /^https?:\/\/(www\.)?londonlanguageclub\.co\.uk\// }] }).lean();
  for (const row of leftovers) {
    const set: Json = {};
    for (const key of ['ogImageUrl', 'twitterImageUrl'] as const) {
      const src = row[key];
      if (!src || !/^https?:\/\/(www\.)?londonlanguageclub\.co\.uk\//.test(src)) continue;
      if (!uploaded.has(src)) {
        const name = decodeURIComponent(path.basename(new URL(src).pathname)).replace(/[^\w.-]+/g, '-');
        const filename = `seo-${name}`;
        const existing = await Upload.findOne({ filename, folder: FOLDER }).lean();
        if (existing) uploaded.set(src, `/uploads/${existing.filename}`);
        else if (dry) uploaded.set(src, `/uploads/${filename}`);
        else {
          const res = await fetch(src, { headers: { 'User-Agent': 'Mozilla/5.0 (compatible; JU-SEO-migration/1.0)' } });
          if (!res.ok) { console.log(`  ! could not download ${src} (HTTP ${res.status})`); continue; }
          uploaded.set(src, await importImage(Buffer.from(await res.arrayBuffer()), name, filename));
        }
      }
      set[key] = uploaded.get(src);
    }
    if (!Object.keys(set).length) continue;
    console.log(`  ${dry ? '~' : '+'} ${row.pageSlug.padEnd(70)} image → ${Object.values(set).join(', ')}`);
    if (!dry) await PageSeo.updateOne({ _id: row._id }, { $set: set });
  }

  const ours = [...known];
  const untouched = ours.filter((p) => !rows.some((r) => r.path === p));
  console.log(`\nUpdated ${updated} SEO rows. Skipped ${skipped.length} live URLs:`);
  skipped.forEach((s) => console.log(`  - ${s}`));
  console.log(`\nOur ${untouched.length} rows with no live counterpart (left as they were):`);
  untouched.forEach((p) => console.log(`  - ${p}`));

  await mongoose.disconnect();
  console.log(dry ? '\nDry run finished: nothing written.' : '\nDone.');
}

main().catch(async (error: unknown) => {
  console.error(error);
  await mongoose.disconnect().catch(() => undefined);
  process.exitCode = 1;
});
