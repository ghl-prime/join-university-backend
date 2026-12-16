/**
 * Applies the AEO / GEO content update in `seed/aeo-content.json` to the stored pages:
 *   npm run content:aeo                              apply (a backup of every changed page is written first)
 *   npm run content:aeo -- --dry                     only report what would change
 *   npm run content:aeo -- --restore <backup.json>   put the backed-up sections back
 *
 * A field is changed only while it still holds one of the edit's `from` values (null = the field is missing), so a
 * heading or answer that was later edited in the admin is left alone and reported. Safe to run any number of times.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';

import mongoose from 'mongoose';
import { z } from 'zod';

import { loadEnvFile } from '@/config/load-env-file.js';
import { ensureSrvResolution } from '@/config/srv-dns.js';
import { Page } from '@/modules/pages/page.model.js';
import { revalidateFrontend } from '@/services/revalidate.js';

loadEnvFile();

type Json = Record<string, unknown>;
type Edit = { page: string; path: string; from: unknown[]; to: unknown };

const SEED_FILE = path.resolve(process.cwd(), 'seed', 'aeo-content.json');
const BACKUP_DIR = path.resolve(process.cwd(), 'seed', 'backups');
const args = process.argv.slice(2);
const dry = args.includes('--dry');
const restoreIndex = args.indexOf('--restore');
const restoreFile = restoreIndex >= 0 ? args[restoreIndex + 1] : undefined;

const getAt = (obj: unknown, dotPath: string): unknown =>
  dotPath.split('.').reduce<unknown>((at, key) => (at && typeof at === 'object' ? (at as Json)[key] : undefined), obj);

/** Parent of the field must already be stored (a section the database does not have yet is left to `content:sync`). */
const parentExists = (sections: Json, dotPath: string) => {
  const parent = dotPath.split('.').slice(0, -1).join('.');
  return !parent || (getAt(sections, parent) !== undefined && getAt(sections, parent) !== null);
};

async function connect() {
  const env = z.object({ DATABASE_URI: z.string().min(1), DB_NAME: z.string().optional() }).parse(process.env);
  await ensureSrvResolution(env.DATABASE_URI, process.env.DNS_FALLBACK_SERVERS);
  await mongoose.connect(env.DATABASE_URI, {
    ...(env.DB_NAME ? { dbName: env.DB_NAME } : {}),
    serverSelectionTimeoutMS: 15_000,
  });
  console.log(`Connected to "${mongoose.connection.name}"${dry ? ' (dry run)' : ''}`);
}

async function restore(file: string) {
  const backup = JSON.parse(await readFile(path.resolve(file), 'utf8')) as { pages: { slug: string; sections: Json }[] };
  for (const page of backup.pages) {
    console.log(`  ↺ page "${page.slug}"`);
    if (!dry) await Page.updateOne({ slug: page.slug }, { $set: { sections: page.sections } });
  }
  if (!dry) revalidateFrontend({ paths: ['/'], tags: backup.pages.map((p) => `page:${p.slug}`).concat('layout') });
}

async function apply() {
  const { edits } = JSON.parse(await readFile(SEED_FILE, 'utf8')) as { edits: Edit[] };
  const slugs = [...new Set(edits.map((e) => e.page))];
  const changed: { slug: string; sections: Json }[] = [];
  const updates = new Map<string, Json>();

  for (const slug of slugs) {
    const stored = await Page.findOne({ slug }).lean();
    if (!stored) {
      console.log(`  - page "${slug}" is not in the database: skipped (the website shows its built-in content)`);
      continue;
    }
    const sections = (stored.sections ?? {}) as Json;
    const set: Json = {};
    for (const edit of edits.filter((e) => e.page === slug)) {
      const current = getAt(sections, edit.path);
      const label = `"${slug}" ${edit.path}`;
      if (isDeepStrictEqual(current, edit.to)) {
        console.log(`  = ${label}: already up to date`);
      } else if (!parentExists(sections, edit.path)) {
        console.log(`  - ${label}: section not stored yet, skipped (run content:sync to add it)`);
      } else if (
        ((current === undefined || current === null) && edit.from.includes(null)) ||
        edit.from.some((value) => value !== null && isDeepStrictEqual(value, current))
      ) {
        console.log(`  + ${label}`);
        set[`sections.${edit.path}`] = edit.to;
      } else {
        console.log(`  ! ${label}: edited in the admin since, left as it is`);
      }
    }
    if (Object.keys(set).length) {
      changed.push({ slug, sections });
      updates.set(slug, set);
    }
  }

  if (!changed.length) return console.log('Nothing to change.');
  if (dry) return;

  await mkdir(BACKUP_DIR, { recursive: true });
  const backupFile = path.join(BACKUP_DIR, `aeo-content-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
  await writeFile(backupFile, `${JSON.stringify({ createdAt: new Date().toISOString(), pages: changed }, null, 2)}\n`);
  console.log(`Backup written to ${path.relative(process.cwd(), backupFile)}`);

  for (const [slug, set] of updates) await Page.updateOne({ slug }, { $set: set });
  revalidateFrontend({ paths: ['/'], tags: [...updates.keys()].map((s) => `page:${s}`).concat('layout') });
}

async function main() {
  await connect();
  if (restoreIndex >= 0) {
    if (!restoreFile) throw new Error('Usage: npm run content:aeo -- --restore <backup.json>');
    await restore(restoreFile);
  } else {
    await apply();
  }
  await mongoose.disconnect();
  console.log(dry ? 'Dry run finished: nothing written.' : 'Done.');
}

main().catch(async (error: unknown) => {
  console.error(error);
  await mongoose.disconnect().catch(() => undefined);
  process.exitCode = 1;
});
