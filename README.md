# Join University — backend API

Express 5 + TypeScript + MongoDB (Mongoose) API for the Join University website (joinuniversity.org.uk: public content +
forms) and its admin dashboard. Same structure as the London Language Club backend it was derived from (itself adapted
from the Veritas Pathways backend) — see [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Setup

```bash
cd backend-joinuniversity
npm install
cp .env.example .env        # then fill in DATABASE_URI, JWT secrets, SEED_ADMIN_* …
npm run seed:validate       # checks seed/data/*.json against the API schemas (no DB needed)
npm run seed                # loads the site content + creates the first super admin
npm run dev                 # http://localhost:5001/api/v1/health  (dev port 5001; LLC's backend uses 5000)
```

Requires Node ≥ 20.12 and a MongoDB 6+ database (Atlas or local). Use a database of its own (`DB_NAME=joinuniversity`):
never share one with the London Language Club backend.

### Run it

| Goal                     | Command                                                                                                       |
| ------------------------ | ------------------------------------------------------------------------------------------------------------- |
| Development (watch mode) | `npm run dev`                                                                                                 |
| Production               | `npm run build` then `NODE_ENV=production npm start` (set `CORS_ORIGINS`, `PUBLIC_API_URL`, `TRUST_PROXY`)   |
| Health / DB check        | `GET /api/v1/health` (liveness), `GET /api/v1/health/ready` (`database: connected`)                          |
| Seed a fresh database    | `npm run seed:validate && npm run seed` (see [Seed data](#seed-data))                                         |
| Re-seed (idempotent)     | `npm run seed` again: upserts by natural key, never duplicates, never deletes                                 |
| Create the first admin   | set `SEED_ADMIN_NAME/EMAIL/PASSWORD` in `.env`, run `npm run seed` (created once as `super_admin`; an existing account is never changed) |
| More admins              | sign in as a super admin and `POST /api/v1/admin/users` (roles `super_admin` / `admin` / `editor`)           |

If the system DNS cannot resolve the SRV record of a `mongodb+srv://` URI (error `querySrv ECONNREFUSED`), the API and
the seed script automatically switch Node to public DNS (`DNS_FALLBACK_SERVERS`, default `8.8.8.8,1.1.1.1`).

## Scripts

| Script                  | What it does                                                                                       |
| ----------------------- | -------------------------------------------------------------------------------------------------- |
| `npm run dev`           | Run `src/server.ts` with tsx in watch mode                                                         |
| `npm run build`         | `tsc` (strict) + `tsc-alias` → `dist/`                                                             |
| `npm start`             | Run the compiled server (`dist/server.js`)                                                         |
| `npm run typecheck`     | Type-check without emitting                                                                        |
| `npm run lint` / `lint:fix` | ESLint (flat config, typescript-eslint strict type-checked)                                    |
| `npm run format`        | Prettier                                                                                           |
| `npm run seed:validate` | Validate every `seed/data/*.json` record with the module zod schemas; no database connection       |
| `npm run seed`          | Validate, then upsert all records by natural key (idempotent); create the super admin from env     |
| `npm run seed:reset`    | Same, but wipe the seeded collections first (never touches users or form inboxes)                  |
| `npm run seed -- --insert-only` | Only insert missing records (keeps edits made in the admin)                                |
| `npm run seed -- --only=courses,blog-posts` | Seed selected files only                                               |
| `npm run seed:prod`     | Seed from the compiled build (`node dist/scripts/seed.js`)                                         |
| `npm run seed:extract`  | Regenerate `seed/data/*.json` from `../frontend-joinuniversity/src/content` + the live JU WordPress site             |

## Environment variables

All variables are validated at start-up (`src/config/env.ts`); empty values count as unset. See `.env.example`.

| Variable                                                                               | Required | Default / notes                                                                 |
| -------------------------------------------------------------------------------------- | -------- | ------------------------------------------------------------------------------- |
| `DATABASE_URI`, `DB_NAME`                                                              | yes / no | MongoDB connection string; `DB_NAME` overrides the db in the URI (use `joinuniversity`) |
| `DNS_FALLBACK_SERVERS`                                                                 | no       | Public DNS used only when the local resolver refuses SRV lookups (`8.8.8.8,1.1.1.1`) |
| `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`                                              | yes      | ≥ 32 chars each                                                                 |
| `JWT_ACCESS_EXPIRES_IN`, `JWT_REFRESH_EXPIRES_IN`                                      | no       | `15m`, `7d`                                                                     |
| `BCRYPT_SALT_ROUNDS`                                                                   | no       | `12`                                                                            |
| `COOKIE_SAMESITE`, `COOKIE_SECURE`, `COOKIE_DOMAIN`                                    | no       | `lax`; use `none` (HTTPS) when the dashboard is on another site                 |
| `NODE_ENV`, `PORT`, `HOST`, `LOG_LEVEL`, `TRUST_PROXY`                                 | no       | `development`, `5000` (the dev `.env` uses `5001`), `0.0.0.0`, `info`, `0`      |
| `CORS_ORIGINS`                                                                         | prod     | Comma-separated allow-list (any localhost port allowed outside production)      |
| `PUBLIC_API_URL`                                                                       | prod     | Prefix for `/uploads/...` URLs in responses                                     |
| `ADMIN_URL`, `FRONTEND_URL`                                                            | no       | Password-reset link base / website origin                                       |
| `RATE_LIMIT_WINDOW_MINUTES`, `RATE_LIMIT_AUTH_MAX`, `RATE_LIMIT_FORMS_MAX`, `RATE_LIMIT_API_MAX` | no | `15`, `20`, `10`, `600`                                                |
| `JSON_BODY_LIMIT`                                                                      | no       | `2mb`                                                                           |
| `STORAGE_DRIVER`, `UPLOAD_DIR`, `UPLOAD_MAX_FILE_SIZE_MB`, `UPLOAD_MAX_BATCH`          | no       | `local`, `uploads`, `10`, `10`                                                  |
| `IMAGE_MAX_DIMENSION`, `IMAGE_WEBP_QUALITY`                                            | no       | `1600`, `82`                                                                    |
| `FORM_UPLOAD_MAX_FILE_SIZE_MB`, `FORM_UPLOAD_ALLOWED_TYPES`                            | no       | `4`, `pdf,doc,docx,jpg,jpeg,png,webp` — public form attachments (see below)     |
| `MAIL_PROVIDER`                                                                        | no       | `none` \| `smtp` \| `gmail` \| `sendgrid` (no-op when unconfigured)             |
| `MAIL_FROM`, `MAIL_FROM_NAME`, `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, `SENDGRID_API_KEY` | no | Provider credentials                                       |
| `NOTIFY_EMAIL`, `CAREERS_NOTIFY_EMAIL`                                                 | no       | Who is emailed about new submissions                                            |
| `CONTACT_WEBHOOK_URL`, `CAREER_WEBHOOK_URL`, `FORMS_DEFAULT_WEBHOOK_URL`               | no       | CRM webhooks (e.g. GoHighLevel)                                                 |
| `FRONTEND_REVALIDATE_URL`, `FRONTEND_REVALIDATE_SECRET`                                | no       | Next.js on-demand revalidation endpoint + shared secret                         |
| `AIBLOGWRITE_DOMAIN`, `AIBLOGWRITE_SERVER`                                             | no       | Enables the AIBlogWrite import                                                  |
| `SEED_ADMIN_EMAIL`, `SEED_ADMIN_PASSWORD`, `SEED_ADMIN_NAME`                           | seed     | First super admin (password: ≥ 10 chars, a letter and a number)                 |

## Folder structure

```
backend-joinuniversity/
├─ docs/ARCHITECTURE.md
├─ scripts/extract-seed-data.mjs      # regenerates seed/data from the frontend + live site
├─ seed/data/*.json                   # one file per collection (current site content)
├─ uploads/                           # local media (gitignored)
└─ src/
   ├─ server.ts                       # connect DB, listen, graceful shutdown
   ├─ app.ts                          # createApp(): middleware stack
   ├─ config/                         # env (zod), db, .env loader
   ├─ core/                           # AppError, endpoint(), middleware (auth, errors, rate limit, upload),
   │                                  # validation building blocks, inbox helpers, utils (csv, html sanitiser, text)
   ├─ services/                       # mail (providers + template), storage (driver), image (sharp), revalidate, webhook
   ├─ routes/v1.ts                    # /api/v1 public + /api/v1/admin
   ├─ scripts/seed.ts
   ├─ types/express.d.ts
   └─ modules/<feature>/              # *.schema.ts (zod) · *.model.ts · *.service.ts · *.controller.ts · *.routes.ts
      auth · users · courses · course-categories · programme-types · blog · pages · page-seo · settings
      navigation · team-members · testimonials · gallery · media · contact · career-enquiries · form-submissions · health
```

## Response format

```jsonc
// success
{ "success": true, "message": "OK", "data": { /* … */ }, "meta": { "page": 1, "limit": 20, "total": 96, "totalPages": 5 } }
// error
{ "success": false, "message": "Validation failed", "error": { "code": "VALIDATION_ERROR", "details": [{ "path": "email", "message": "…" }] }, "requestId": "…" }
```

## Endpoints (`/api/v1`)

Auth column: **—** public · **auth** any signed-in user · **editor** / **admin** / **super** minimum role (`editor < admin < super_admin`).

### Health & auth

| Method | Path                          | Auth | Purpose                                                                   |
| ------ | ----------------------------- | ---- | ------------------------------------------------------------------------- |
| GET    | `/health`                     | —    | Liveness                                                                  |
| GET    | `/health/ready`               | —    | Readiness (DB connected)                                                  |
| POST   | `/auth/login`                 | —    | `{email,password}` → sets `ju_access`/`ju_refresh` cookies; returns user + tokens |
| POST   | `/auth/refresh`               | —    | Rotate tokens (refresh cookie or `{refreshToken}`)                       |
| POST   | `/auth/logout`                | —    | Clear cookies; `?all=true` revokes all sessions                           |
| POST   | `/auth/forgot-password`       | —    | Email a reset link (needs mail configured)                                |
| POST   | `/auth/reset-password/check`  | —    | Is a reset token valid                                                    |
| POST   | `/auth/reset-password`        | —    | `{token,password}`                                                        |
| GET    | `/auth/me`                    | auth | Current user                                                              |
| PATCH  | `/auth/me`                    | auth | Update own name                                                           |
| PATCH  | `/auth/me/password`           | auth | Change own password (revokes other sessions)                              |

### Public website API

| Method | Path                              | Purpose                                                                                     |
| ------ | --------------------------------- | ------------------------------------------------------------------------------------------- |
| GET    | `/settings`                       | Site settings (siteConfig: phones, WhatsApp, email, address + map link, company reg. no., socials, video channel, hours) |
| GET    | `/navigation`                     | All menus keyed by `header`, `mobile-extra`, `footer`                                       |
| GET    | `/navigation/:key`                | One menu                                                                                    |
| GET    | `/pages/:slug`                    | Page sections (`home`, `about-us`, `courses`, `course-detail`, `medical-foundation`, `international-foundation-year`, `services`, `blog`, `career`, `contact`, `shared`) |
| GET    | `/seo?path=/about-us`             | SEO for a route (derived for `/course/*`, `/blog/*` when no row)                            |
| GET    | `/seo/sitemap`                    | Sitemap entries (`path`, `lastModified`, `changeFrequency`, `priority`)                     |
| GET    | `/courses`                        | Course cards; `?featured=true`, `?directory=true`, `?category=`, `?programmeType=`, `?search=`, `?page=&limit=` |
| GET    | `/courses/:slug`                  | Full course (tabs, curriculum, SEO)                                                         |
| GET    | `/courses/:slug/related`          | Related courses (`?limit=3`)                                                                |
| GET    | `/course-categories`              | Active categories with course counts                                                        |
| GET    | `/programme-types`                | Active programme types (Home carousel cards) with course counts                             |
| GET    | `/blog`                           | Published posts; `?tag=`, `?category=`, `?search=`, `?page=&limit=`                         |
| GET    | `/blog/tags`                      | Tags with counts                                                                            |
| GET    | `/blog/:slug`                     | Full post (HTML body, SEO)                                                                  |
| GET    | `/testimonials`                   | Published reviews (`?limit=`; JU seeds none)                                                |
| GET    | `/team-members`                   | About "Meet Our Experts" members (photo, role, summary, bio blocks)                         |
| GET    | `/gallery`                        | Published tiles; `?album=life-at-ju` \| `video-shorts` (self-hosted MP4s)                   |
| POST   | `/contact`                        | Contact form `{fullName,email,phone,subject,note?,terms:true}` (rate limited)               |
| POST   | `/career-enquiries`               | Career form `{fullName,email,phone,position?,experience?,message?,cvUrl?,terms:true}` + optional `attachment` (CV) |
| POST   | `/forms`                          | Generic form `{formKey,formName,fields:[{key,label,value,type?}]}` + optional `attachment`  |

#### Form attachments (`POST /forms`, `POST /career-enquiries`)

Both endpoints accept JSON (no file) or `multipart/form-data` with **one optional file in the `attachment` field**:

- Text fields go in as normal form fields with the same names as the JSON body. On `/forms`, `fields` is a JSON string
  (`fields=[{"key":"name","label":"Name","value":"Ana"}]`; bracket notation `fields[0][key]=…` also works). On
  `/career-enquiries`, `terms` may be `true` / `on` / `1`.
- Max size `FORM_UPLOAD_MAX_FILE_SIZE_MB` (default **4 MB**); types from `FORM_UPLOAD_ALLOWED_TYPES` (default
  **pdf, doc, docx, jpg, jpeg, png, webp**). The extension and the MIME type must both match. An empty file input is ignored.
- The text fields are validated first; the file is written only for a valid, non-spam submission, to
  `UPLOAD_DIR/forms/<timestamp>-<random>.<ext>` (stored as uploaded, no image processing).
- Errors (standard envelope, `error.details = { field, maxSizeMb, allowedTypes }`): `413 PAYLOAD_TOO_LARGE` (file too
  big), `400 UNSUPPORTED_FILE_TYPE` (type/extension not allowed), `400 BAD_REQUEST` (more than one file, or a file in
  another field), `400 VALIDATION_ERROR` (text fields).
- The record gets `attachment: { url, name, size, mimetype, key }`; admin list/detail responses return the absolute
  `url`, the CSV export has an `Attachment` column, notification emails and webhooks include the link, and deleting the
  record deletes the file.

### Admin API (`/admin`, signed in)

| Method                | Path                                         | Auth   | Purpose                                                    |
| --------------------- | -------------------------------------------- | ------ | ---------------------------------------------------------- |
| GET, POST             | `/admin/courses`                             | editor | List (all, filters) / create                               |
| GET, PATCH, DELETE    | `/admin/courses/:id`                         | editor | Read / update / delete                                     |
| GET, POST             | `/admin/course-categories`                   | editor | List / create                                              |
| PATCH, DELETE         | `/admin/course-categories/:id`               | editor | Update (rename cascades to courses) / delete (if unused)   |
| GET, POST             | `/admin/programme-types`                     | editor | List / create                                              |
| PATCH, DELETE         | `/admin/programme-types/:id`                 | editor | Update (slug change cascades to courses) / delete (if unused) |
| GET, POST             | `/admin/blog`                                | editor | List (`?status=&source=&search=`) / create                 |
| GET, PATCH, DELETE    | `/admin/blog/:id`                            | editor | Read / update / delete                                     |
| POST                  | `/admin/blog/ai/sync`                        | editor | Import AIBlogWrite posts as drafts (if configured)         |
| GET                   | `/admin/pages`                               | editor | List pages                                                 |
| GET, PUT              | `/admin/pages/:slug`                         | editor | Read / create-or-replace page                              |
| PUT, DELETE           | `/admin/pages/:slug/sections/:key`           | editor | Replace / remove one section (`{value}`)                   |
| DELETE                | `/admin/pages/:slug`                         | admin  | Delete page                                                |
| GET, POST             | `/admin/seo`                                 | editor | List / create SEO rows                                     |
| GET, PATCH, DELETE    | `/admin/seo/:id`                             | editor | Read / update / delete                                     |
| POST                  | `/admin/seo/:id/revalidate`                  | editor | Ask the frontend to revalidate that route                  |
| GET                   | `/admin/navigation`                          | editor | List menus                                                 |
| PUT                   | `/admin/navigation/:key`                     | editor | Create or replace a menu                                   |
| DELETE                | `/admin/navigation/:key`                     | admin  | Delete a menu                                              |
| GET, POST             | `/admin/testimonials`                        | editor | List / create                                              |
| PATCH, DELETE         | `/admin/testimonials/:id`                    | editor | Update / delete                                            |
| GET, POST             | `/admin/team-members`                        | editor | List / create                                              |
| PATCH                 | `/admin/team-members/reorder`                | editor | `{ids:[…]}` sets order                                     |
| PATCH, DELETE         | `/admin/team-members/:id`                    | editor | Update / delete                                            |
| GET, POST             | `/admin/gallery`                             | editor | List (`?album=`) / add item by URL                         |
| POST                  | `/admin/gallery/upload`                      | editor | multipart `files[]` + `album` → media + gallery items      |
| PATCH                 | `/admin/gallery/reorder`                     | editor | `{ids:[…]}` sets order                                     |
| PATCH, DELETE         | `/admin/gallery/:id`                         | editor | Update / delete                                            |
| GET, POST             | `/admin/media`                               | editor | Library (`?search=&type=&folder=`) / multipart upload `files[]` (+`folder`,`alt`,`format`,`quality`,`maxDimension`) |
| PATCH, DELETE         | `/admin/media/:id`                           | editor | Update alt/folder / delete file                            |
| POST                  | `/admin/media/folders`                       | editor | Create folder `{path}`                                     |
| DELETE                | `/admin/media/folders?path=&deleteFiles=`    | admin  | Delete folder                                              |
| GET                   | `/admin/contacts`                            | admin  | Inbox (`?unread=&status=&search=&page=`)                   |
| GET                   | `/admin/contacts/export.csv`                 | admin  | CSV export (`?from=&to=&status=`)                          |
| GET, PATCH, DELETE    | `/admin/contacts/:id`                        | admin  | Read / `{isRead,status,adminNotes}` / delete               |
| GET, GET, GET/PATCH/DELETE | `/admin/career-enquiries`, `/export.csv`, `/:id` | admin | Same as contacts                                      |
| GET, GET, GET/PATCH/DELETE | `/admin/form-submissions`, `/export.csv`, `/:id` | admin | Same as contacts                                      |
| GET                   | `/admin/form-submissions/settings`           | admin  | Per-form settings                                          |
| PATCH                 | `/admin/form-submissions/settings/:formKey`  | admin  | Webhook URL / enabled / notify email                       |
| POST                  | `/admin/form-submissions/:id/resend`         | admin  | Re-send the webhook                                        |
| GET, PUT, PATCH       | `/admin/settings`                            | admin  | Read / replace / patch site settings                       |
| GET, POST             | `/admin/users`                               | admin  | List / create accounts (lower rank than yours)             |
| GET, PATCH, DELETE    | `/admin/users/:id`                           | admin  | Read / update name-role-active / delete                    |
| PATCH                 | `/admin/users/:id/password`                  | admin  | Set a password (signs the user out everywhere)             |
| GET                   | `/admin/stats`                               | editor | Dashboard overview: content counts (courses, posts, SEO, pages, testimonials, gallery, media, programme types, team); inbox counts + recent submissions + user count for admin+ |
| GET                   | `/admin/courses/meta`                        | editor | Distinct `level`s with counts + published/draft totals (list filters). The course list also takes `programmeType=`, `level=`, `featured=true\|false`, `sort=order\|title\|-title\|updated\|-updated` |
| GET                   | `/admin/blog/meta`                           | editor | Existing categories, tags and authors (editor suggestions). The post list also takes `category=` and `sort=updated\|-updated\|title\|-title\|published\|-published` |
| GET                   | `/admin/blog/ai/status`                      | editor | `{enabled}`: whether the AIBlogWrite import is configured  |
| GET                   | `/admin/seo?type=&locale=&indexable=`        | editor | `type` = `page`, `course`, `course-category`, `blog`; `indexable=true\|false` filters on `robotsIndex`; `meta.types` carries the per-type counts. Rows have an `hreflang: [{locale, href}]` field |
| GET                   | `/admin/media/:id/usage`                     | editor | Records that reference a library file (courses, posts, team members, programme types, gallery, SEO, pages, settings, testimonials): `{total, references:[{type,id,title,path,field}]}` |
| GET                   | `/admin/form-submissions/forms`              | admin  | One row per form (counts, last submission, webhook settings). `GET /admin/form-submissions` and `/export.csv` accept `formKey=` |
| PATCH                 | `/admin/{contacts,career-enquiries,form-submissions}/bulk` | admin | `{ids:[…≤200], update:{isRead?, status?}}` → `{matched, modified}` |
| POST                  | `/admin/{contacts,career-enquiries,form-submissions}/bulk-delete` | admin | `{ids:[…≤200]}` → `{deleted}` (attachments are removed too) |

Notes for the dashboard:

- Images can be removed with `null`: `image` / `heroImage` on courses, `coverImage` on blog posts and `iconSrc` on programme types
  (`undefined` leaves the field unchanged). The public API treats a missing and a `null` image the same.
- `programmeTypes` on a course must be slugs of existing programme types; the course list is filterable by `programmeType`.
- The visibility tracker of the London Language Club backend is intentionally not part of this API.

Uploaded files are served from `/uploads/<file>` (outside `/api/v1`); form attachments from `/uploads/forms/<file>`.

## Seed data

`seed/data/` — one JSON array per collection. Regenerate with `npm run seed:extract` (reads
`../frontend-joinuniversity/src/content`, fetches the live joinuniversity.org.uk WordPress REST API and course/blog pages
with a generic user agent, never downloads media: image/video fields reference the frontend's `/images/...` and
`/videos/...` paths — checked to exist — or the live WordPress URL for blog posts that have no local image).

| File                     | Collection         | Key                   | Records | Notes                                                                                          |
| ------------------------ | ------------------ | --------------------- | ------- | ---------------------------------------------------------------------------------------------- |
| `site-settings.json`     | `sitesettings`     | `key`                 | 1       | siteConfig: phone/WhatsApp (+44 20 7183 6569), email, address, company no., socials, hours      |
| `navigation.json`        | `navigations`      | `key`                 | 3       | header, mobile-extra, footer (footer links the internal `/privacy-policy`)                     |
| `course-categories.json` | `coursecategories` | `slug`                | 11      | with `seo`                                                                                     |
| `programme-types.json`   | `programmetypes`   | `slug`                | 7       | Home carousel cards                                                                            |
| `courses.json`           | `courses`          | `slug`                | 197     | 195 live courses (tabs, `level`, quick `facts`, `fees`, live SEO) + 2 frontend-only (unpublished) |
| `blog-posts.json`        | `blogs`            | `slug`                | 66      | 63 live posts (body, tags, date, SEO) + 3 empty drafts for frontend cards with no live article  |
| `pages.json`             | `pages`            | `slug`                | 12      | home … contact, `privacy-policy` (full text in `legalDocument`), `shared`                    |
| `page-seo.json`          | `pageseos`         | `pageSlug` + `locale` | 270     | 10 static pages (live `<head>`), 197 courses, 63 blog posts; privacy + 2 unpublished courses noindex |
| `team-members.json`      | `teammembers`      | `slug`                | 5       | About "Meet Our Experts"                                                                        |
| `testimonials.json`      | `testimonials`     | `key`                 | 0       | JU shows no reviews widget; the collection is kept for the admin                                |
| `gallery.json`           | `galleryitems`     | `key`                 | 21      | 17 "Life at JU" photos + 4 self-hosted video shorts (relative paths; uploads stay `/uploads/...`) |

The super admin comes from `SEED_ADMIN_EMAIL` / `SEED_ADMIN_PASSWORD` (never stored in files).
