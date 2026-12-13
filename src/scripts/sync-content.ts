/**
 * Adds content that is in `seed/data` but missing from the database, without overwriting anything:
 *   npm run content:sync              apply
 *   npm run content:sync -- --dry     only report what would be added
 *
 * - pages: every section / nested field present in pages.json but absent in the stored page is added
 *   (arrays and strings that already exist are left as they are, so admin edits are never replaced);
 *   pages that do not exist yet are created.
 * - course categories: summary, image and icon are filled where empty.
 * - page SEO: rows (path + locale) missing from the database are created; existing rows are never changed.
 * Safe to run any number of times.
 */
import { readFile } from 'node:fs/promises';
import path from 'node:path';

import mongoose from 'mongoose';
import { z } from 'zod';

import { loadEnvFile } from '@/config/load-env-file.js';
import { ensureSrvResolution } from '@/config/srv-dns.js';
import { CourseCategory } from '@/modules/course-categories/course-category.model.js';
import { PageSeo } from '@/modules/page-seo/page-seo.model.js';
import { Page } from '@/modules/pages/page.model.js';

loadEnvFile();

type Json = Record<string, unknown>;
const DATA_DIR = path.resolve(process.cwd(), 'seed', 'data');
const dry = process.argv.includes('--dry');
const isObject = (v: unknown): v is Json => !!v && typeof v === 'object' && !Array.isArray(v);

/** Dot paths (with values) of `source` that `target` does not have. Recurses into plain objects only. */
function missing(target: unknown, source: Json, prefix = ''): [string, unknown][] {
  const out: [string, unknown][] = [];
  for (const [key, value] of Object.entries(source)) {
    const at = prefix ? `${prefix}.${key}` : key;
    const current = isObject(target) ? target[key] : undefined;
    if (current === undefined || current === null) out.push([at, value]);
    else if (isObject(value) && isObject(current)) out.push(...missing(current, value, at));
  }
  return out;
}

const readJson = async <T>(file: string) => JSON.parse(await readFile(path.join(DATA_DIR, file), 'utf8')) as T;

async function main() {
  const env = z.object({ DATABASE_URI: z.string().min(1), DB_NAME: z.string().optional() }).parse(process.env);
  await ensureSrvResolution(env.DATABASE_URI, process.env.DNS_FALLBACK_SERVERS);
  await mongoose.connect(env.DATABASE_URI, {
    ...(env.DB_NAME ? { dbName: env.DB_NAME } : {}),
    serverSelectionTimeoutMS: 15_000,
  });
  console.log(`Connected to "${mongoose.connection.name}"${dry ? ' (dry run)' : ''}`);

  const pages = await readJson<{ slug: string; sections?: Json; [k: string]: unknown }[]>('pages.json');
  for (const seed of pages) {
    const stored = await Page.findOne({ slug: seed.slug }).lean();
    if (!stored) {
      console.log(`  + page "${seed.slug}" (new)`);
      if (!dry) await Page.create(seed);
      continue;
    }
    const add = missing(stored.sections ?? {}, seed.sections ?? {});
    if (!add.length) continue;
    console.log(`  + page "${seed.slug}": ${add.map(([p]) => p).join(', ')}`);
    if (!dry) {
      await Page.updateOne({ _id: stored._id }, { $set: Object.fromEntries(add.map(([p, v]) => [`sections.${p}`, v])) });
    }
  }

  const categories = await readJson<{ slug: string; summary?: string; image?: Json; icon?: string }[]>(
    'course-categories.json',
  );
  for (const seed of categories) {
    const stored = await CourseCategory.findOne({ slug: seed.slug }).lean();
    if (!stored) continue;
    const add = (['summary', 'image', 'icon'] as const).filter((k) => seed[k] !== undefined && !stored[k]);
    if (!add.length) continue;
    console.log(`  + category "${seed.slug}": ${add.join(', ')}`);
    if (!dry) await CourseCategory.updateOne({ _id: stored._id }, { $set: Object.fromEntries(add.map((k) => [k, seed[k]])) });
  }

  const seoRows = await readJson<{ pageSlug: string; locale?: string; [k: string]: unknown }[]>('page-seo.json');
  for (const seed of seoRows) {
    const locale = seed.locale ?? 'en';
    if (await PageSeo.exists({ pageSlug: seed.pageSlug, locale })) continue;
    console.log(`  + seo "${seed.pageSlug}" (${locale})`);
    if (!dry) await PageSeo.create({ ...seed, locale });
  }

  await mongoose.disconnect();
  console.log(dry ? 'Dry run finished: nothing written.' : 'Done.');
}

main().catch(async (error: unknown) => {
  console.error(error);
  await mongoose.disconnect().catch(() => undefined);
  process.exitCode = 1;
});
