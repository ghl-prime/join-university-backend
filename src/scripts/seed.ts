/**
 * Seeds MongoDB with the Join University site content from `seed/data/*.json`.
 *
 *   npm run seed:validate          validate every JSON file against the API's zod schemas (no database needed)
 *   npm run seed                   validate, then upsert every record by its natural key (slug / key / path)
 *   npm run seed -- --reset        wipe the seeded collections first (never touches users or form inboxes)
 *   npm run seed -- --insert-only  only insert records that do not exist yet (keeps admin edits)
 *   npm run seed -- --only=courses,blog-posts
 *
 * Needs DATABASE_URI (and optionally DB_NAME). The first super admin is created from SEED_ADMIN_EMAIL /
 * SEED_ADMIN_PASSWORD (+ SEED_ADMIN_NAME) when no account with that email exists; an existing account is left alone.
 */
import { readFile } from 'node:fs/promises';
import path from 'node:path';

import bcrypt from 'bcryptjs';
import mongoose, { type Model } from 'mongoose';
import { z } from 'zod';
import { ensureSrvResolution } from '@/config/srv-dns.js';

import { loadEnvFile } from '@/config/load-env-file.js';
import { prepareBlogPost } from '@/modules/blog/blog.content.js';
import { Blog } from '@/modules/blog/blog.model.js';
import { blogImportFields } from '@/modules/blog/blog.schema.js';
import { CourseCategory } from '@/modules/course-categories/course-category.model.js';
import { courseCategoryFields } from '@/modules/course-categories/course-category.schema.js';
import { Course } from '@/modules/courses/course.model.js';
import { courseFields } from '@/modules/courses/course.schema.js';
import { GalleryItem } from '@/modules/gallery/gallery.model.js';
import { galleryFields } from '@/modules/gallery/gallery.schema.js';
import { Navigation } from '@/modules/navigation/navigation.model.js';
import { navigationFields } from '@/modules/navigation/navigation.schema.js';
import { PageSeo } from '@/modules/page-seo/page-seo.model.js';
import { pageSeoFields } from '@/modules/page-seo/page-seo.schema.js';
import { Page } from '@/modules/pages/page.model.js';
import { pageFields } from '@/modules/pages/page.schema.js';
import { ProgrammeType } from '@/modules/programme-types/programme-type.model.js';
import { programmeTypeFields } from '@/modules/programme-types/programme-type.schema.js';
import { SiteSettings } from '@/modules/settings/settings.model.js';
import { siteSettingsFields } from '@/modules/settings/settings.schema.js';
import { Testimonial } from '@/modules/testimonials/testimonial.model.js';
import { testimonialFields } from '@/modules/testimonials/testimonial.schema.js';
import { TeamMember } from '@/modules/team-members/team-member.model.js';
import { teamMemberFields } from '@/modules/team-members/team-member.schema.js';
import { User } from '@/modules/users/user.model.js';
import { email as emailSchema, password as passwordSchema } from '@/modules/users/user.schema.js';

loadEnvFile();

const DATA_DIR = path.resolve(process.cwd(), 'seed', 'data');
const seedKey = z
  .string()
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
  .max(120);

type Doc = Record<string, unknown>;

interface Collection {
  file: string;
  schema: z.ZodType<Doc>;
  // Mongoose models differ in their generic parameters; only the untyped document API is used here.
  model: Model<Doc>;
  /** Natural key used for idempotent upserts. */
  filter: (doc: Doc) => Doc;
  transform?: (doc: Doc) => Doc;
}

const asModel = (model: unknown) => model as Model<Doc>;
const key = (field: string) => (doc: Doc) => ({ [field]: doc[field] });

const COLLECTIONS: Collection[] = [
  {
    file: 'site-settings.json',
    schema: siteSettingsFields.extend({ key: z.literal('site') }).strict(),
    model: asModel(SiteSettings),
    filter: key('key'),
  },
  {
    file: 'navigation.json',
    schema: navigationFields.strict(),
    model: asModel(Navigation),
    filter: key('key'),
  },
  {
    file: 'course-categories.json',
    schema: courseCategoryFields.strict(),
    model: asModel(CourseCategory),
    filter: key('slug'),
  },
  {
    file: 'programme-types.json',
    schema: programmeTypeFields.strict(),
    model: asModel(ProgrammeType),
    filter: key('slug'),
  },
  { file: 'courses.json', schema: courseFields.strict(), model: asModel(Course), filter: key('slug') },
  {
    file: 'blog-posts.json',
    schema: blogImportFields.strict(),
    model: asModel(Blog),
    filter: key('slug'),
    transform: (doc) => prepareBlogPost(doc),
  },
  { file: 'pages.json', schema: pageFields.strict(), model: asModel(Page), filter: key('slug') },
  {
    file: 'page-seo.json',
    schema: pageSeoFields.strict(),
    model: asModel(PageSeo),
    filter: (doc) => ({ pageSlug: doc.pageSlug, locale: doc.locale ?? 'en' }),
  },
  {
    file: 'testimonials.json',
    schema: testimonialFields.extend({ key: seedKey }).strict(),
    model: asModel(Testimonial),
    filter: key('key'),
  },
  {
    file: 'team-members.json',
    schema: teamMemberFields.strict(),
    model: asModel(TeamMember),
    filter: key('slug'),
  },
  {
    file: 'gallery.json',
    schema: galleryFields.extend({ key: seedKey }).strict(),
    model: asModel(GalleryItem),
    filter: key('key'),
  },
];

// ------------------------------------------------------------------------------------------------ CLI

const argv = process.argv.slice(2);
const flag = (name: string) => argv.includes(`--${name}`);
const only = argv
  .find((arg) => arg.startsWith('--only='))
  ?.slice('--only='.length)
  .split(',')
  .map((name) => name.trim().replace(/\.json$/, ''));
const options = {
  validateOnly: flag('validate-only'),
  reset: flag('reset'),
  insertOnly: flag('insert-only'),
};
const selected = only ? COLLECTIONS.filter((c) => only.includes(c.file.replace(/\.json$/, ''))) : COLLECTIONS;

const log = (message: string) => {
  process.stdout.write(`${message}\n`);
};

// ------------------------------------------------------------------------------------------ validation

interface Loaded {
  collection: Collection;
  docs: Doc[];
}

const loadAndValidate = async (): Promise<Loaded[]> => {
  const loaded: Loaded[] = [];
  const problems: string[] = [];

  for (const collection of selected) {
    const raw: unknown = JSON.parse(await readFile(path.join(DATA_DIR, collection.file), 'utf8'));
    if (!Array.isArray(raw)) {
      problems.push(`${collection.file}: expected a JSON array`);
      continue;
    }
    const docs: Doc[] = [];
    const seen = new Set<string>();
    raw.forEach((item: unknown, index) => {
      const result = collection.schema.safeParse(item);
      if (!result.success) {
        for (const issue of result.error.issues) {
          problems.push(`${collection.file}[${index}].${issue.path.join('.')}: ${issue.message}`);
        }
        return;
      }
      const identity = JSON.stringify(collection.filter(result.data));
      if (seen.has(identity)) problems.push(`${collection.file}[${index}]: duplicate key ${identity}`);
      seen.add(identity);
      docs.push(result.data);
    });
    loaded.push({ collection, docs });
    log(`  ✓ ${collection.file.padEnd(24)} ${String(docs.length).padStart(4)} record(s)`);
  }

  // Cross-file checks: every course category and programme type a course uses exists.
  const categories = loaded.find((l) => l.collection.file === 'course-categories.json');
  const programmeTypes = loaded.find((l) => l.collection.file === 'programme-types.json');
  const courses = loaded.find((l) => l.collection.file === 'courses.json');
  if (categories && courses) {
    const names = new Set(categories.docs.map((d) => d.name));
    for (const course of courses.docs) {
      if (!names.has(course.category))
        problems.push(`courses.json: ${String(course.slug)} uses unknown category`);
    }
  }
  if (programmeTypes && courses) {
    const slugs = new Set(programmeTypes.docs.map((d) => d.slug));
    for (const course of courses.docs) {
      const used = Array.isArray(course.programmeTypes) ? (course.programmeTypes as unknown[]) : [];
      for (const type of used) {
        if (!slugs.has(type))
          problems.push(`courses.json: ${String(course.slug)} uses unknown programme type`);
      }
    }
  }

  if (problems.length) {
    log(`\n${problems.length} validation problem(s):`);
    for (const problem of problems.slice(0, 100)) log(`  ✗ ${problem}`);
    throw new Error('Seed data is invalid; nothing was written.');
  }
  return loaded;
};

// ---------------------------------------------------------------------------------------------- write

const seedAdmin = async () => {
  const rawEmail = process.env.SEED_ADMIN_EMAIL;
  const rawPassword = process.env.SEED_ADMIN_PASSWORD;
  if (!rawEmail || !rawPassword) {
    log('  - admin: SEED_ADMIN_EMAIL / SEED_ADMIN_PASSWORD not set; no account created');
    return;
  }
  const email = emailSchema.parse(rawEmail);
  const password = passwordSchema.parse(rawPassword);
  if (await User.exists({ email })) {
    log(`  - admin: ${email} already exists; left unchanged`);
    return;
  }
  const rounds = Number(process.env.BCRYPT_SALT_ROUNDS) || 12;
  await User.create({
    name: process.env.SEED_ADMIN_NAME ?? 'JU Admin',
    email,
    password: await bcrypt.hash(password, rounds),
    role: 'super_admin',
  });
  log(`  ✓ admin: created super_admin ${email}`);
};

const write = async (loaded: Loaded[]) => {
  const env = z
    .object({
      DATABASE_URI: z.string().min(1, 'DATABASE_URI is required to seed'),
      DB_NAME: z.string().optional(),
    })
    .parse(process.env);
  await ensureSrvResolution(env.DATABASE_URI, process.env.DNS_FALLBACK_SERVERS);
  await mongoose.connect(env.DATABASE_URI, {
    ...(env.DB_NAME ? { dbName: env.DB_NAME } : {}),
    serverSelectionTimeoutMS: 15_000,
  });
  log(`\nConnected to database "${mongoose.connection.name}"`);

  try {
    for (const { collection, docs } of loaded) {
      const { model } = collection;
      await model.createIndexes();
      if (options.reset) {
        const { deletedCount } = await model.deleteMany({});
        log(`  - ${model.collection.name}: removed ${deletedCount}`);
      }
      const operations = docs.map((doc) => {
        const prepared = collection.transform ? collection.transform(doc) : doc;
        return {
          updateOne: {
            filter: collection.filter(prepared),
            update: options.insertOnly ? { $setOnInsert: prepared } : { $set: prepared },
            upsert: true,
          },
        };
      });
      const result = await model.bulkWrite(operations, { ordered: false });
      log(
        `  ✓ ${model.collection.name.padEnd(18)} inserted ${result.upsertedCount}, updated ${result.modifiedCount}, unchanged ${
          docs.length - result.upsertedCount - result.modifiedCount
        }`,
      );
    }
    if (!only || only.includes('users')) await seedAdmin();
  } finally {
    await mongoose.disconnect();
  }
};

const main = async () => {
  log(`Seed data: ${DATA_DIR}`);
  log('Validating against the API schemas…');
  const loaded = await loadAndValidate();
  if (options.validateOnly) {
    log('\nValidation passed (validate-only: no database connection made).');
    return;
  }
  await write(loaded);
  log('\nSeed complete.');
};

main().catch((error: unknown) => {
  log(error instanceof Error ? `\n${error.message}` : String(error));
  process.exitCode = 1;
});
