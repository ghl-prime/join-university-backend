# Join University — backend API

Express 5 + TypeScript + MongoDB (Mongoose) API for the JU website (public content + forms) and its admin dashboard.
Adapted from the Veritas Pathways backend — see [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Setup

```bash
cd backend
npm install
cp .env.example .env        # then fill in DATABASE_URI, JWT secrets, SEED_ADMIN_* ... (see "Environment variables")
npm run seed:validate       # checks seed/data/*.json against the API schemas (no DB needed)
npm run seed                # loads the site content + creates the first super admin
npm run dev                 # http://localhost:5000/api/v1/health
```

Requires Node >= 20.12 and a MongoDB 6+ database (Atlas or local).

### Run it

| Goal                          | Command                                                                                                                                   |
| ----------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| Development (watch mode)      | `npm run dev`                                                                                                                             |
| Production                    | `npm run build` then `NODE_ENV=production npm start` (set `CORS_ORIGINS`, `PUBLIC_API_URL`, `TRUST_PROXY`)                                |
| Health / DB check             | `GET /api/v1/health` (liveness), `GET /api/v1/health/ready` (`database: connected`)                                                       |
| Seed a fresh database         | `npm run seed:validate && npm run seed` (see [Seed data](#seed-data))                                                                     |
| Re-seed (idempotent)          | `npm run seed` again: upserts by natural key, never duplicates, never deletes                                                             |
| Re-seed, keep admin edits     | `npm run seed -- --insert-only`                                                                                                           |
| Re-seed only some collections | `npm run seed -- --only=courses,blog-posts,page-seo`                                                                                      |
| Create the first admin        | set `SEED_ADMIN_NAME/EMAIL/PASSWORD` in `.env`, run `npm run seed` (created once, as `super_admin`; an existing account is never changed) |
| More admins                   | sign in as a super admin and `POST /api/v1/admin/users` (roles `super_admin` / `admin` / `editor`)                                        |

If the system DNS cannot resolve the SRV record of a `mongodb+srv://` URI (error `querySrv ECONNREFUSED`), the API and
the seed script automatically switch Node to public DNS (`DNS_FALLBACK_SERVERS`, default `8.8.8.8,1.1.1.1`).

## Scripts

| Script                                      | What it does                                                                                                                                                 |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `npm run dev`                               | Run `src/server.ts` with tsx in watch mode                                                                                                                   |
| `npm run build`                             | `tsc` (strict) + `tsc-alias` → `dist/`                                                                                                                       |
| `npm start`                                 | Run the compiled server (`dist/server.js`)                                                                                                                   |
| `npm run typecheck`                         | Type-check without emitting                                                                                                                                  |
| `npm test`                                  | Vitest unit + integration tests (no database, no live API calls)                                                                                             |
| `npm run lint` / `lint:fix`                 | ESLint (flat config, typescript-eslint strict type-checked)                                                                                                  |
| `npm run format`                            | Prettier                                                                                                                                                     |
| `npm run seed:validate`                     | Validate every `seed/data/*.json` record with the module zod schemas; no database connection                                                                 |
| `npm run seed`                              | Validate, then upsert all records by natural key (idempotent); create the super admin from env                                                               |
| `npm run seed:reset`                        | Same, but wipe the seeded collections first (never touches users or form inboxes)                                                                            |
| `npm run seed -- --insert-only`             | Only insert missing records (keeps edits made in the admin)                                                                                                  |
| `npm run seed -- --only=courses,blog-posts` | Seed selected files only                                                                                                                                     |
| `npm run seed:prod`                         | Seed from the compiled build (`node dist/scripts/seed.js`)                                                                                                   |
| `npm run seed:extract`                      | Regenerate `seed/data/*.json` from `../frontend/src/content` + the live WordPress site (all 190 live courses, live SEO; about 3 minutes, one page at a time) |

## Environment variables

All variables are validated at start-up (`src/config/env.ts`); empty values count as unset. See `.env.example`.

| Variable                                                                                                             | Required | Default / notes                                                                             |
| -------------------------------------------------------------------------------------------------------------------- | -------- | ------------------------------------------------------------------------------------------- |
| `DATABASE_URI`, `DB_NAME`                                                                                            | yes / no | MongoDB connection string; `DB_NAME` overrides the db in the URI                            |
| `DNS_FALLBACK_SERVERS`                                                                                               | no       | Public DNS used only if the system resolver refuses SRV lookups (default `8.8.8.8,1.1.1.1`) |
| `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`                                                                            | yes      | ≥ 32 chars each                                                                             |
| `JWT_ACCESS_EXPIRES_IN`, `JWT_REFRESH_EXPIRES_IN`                                                                    | no       | `15m`, `7d`                                                                                 |
| `BCRYPT_SALT_ROUNDS`                                                                                                 | no       | `12`                                                                                        |
| `COOKIE_SAMESITE`, `COOKIE_SECURE`, `COOKIE_DOMAIN`                                                                  | no       | `lax`; use `none` (HTTPS) when the dashboard is on another site                             |
| `NODE_ENV`, `PORT`, `HOST`, `LOG_LEVEL`, `TRUST_PROXY`                                                               | no       | `development`, `5000`, `0.0.0.0`, `info`, `0`                                               |
| `CORS_ORIGINS`                                                                                                       | prod     | Comma-separated allow-list (any localhost port allowed outside production)                  |
| `PUBLIC_API_URL`                                                                                                     | prod     | Prefix for `/uploads/...` URLs in responses                                                 |
| `ADMIN_URL`, `FRONTEND_URL`                                                                                          | no       | Password-reset link base / website origin                                                   |
| `RATE_LIMIT_WINDOW_MINUTES`, `RATE_LIMIT_AUTH_MAX`, `RATE_LIMIT_FORMS_MAX`, `RATE_LIMIT_API_MAX`                     | no       | `15`, `20`, `10`, `600`                                                                     |
| `JSON_BODY_LIMIT`                                                                                                    | no       | `2mb`                                                                                       |
| `STORAGE_DRIVER`, `UPLOAD_DIR`, `UPLOAD_MAX_FILE_SIZE_MB`, `UPLOAD_MAX_BATCH`                                        | no       | `local`, `uploads`, `10`, `10`                                                              |
| `IMAGE_MAX_DIMENSION`, `IMAGE_WEBP_QUALITY`                                                                          | no       | `1600`, `82`                                                                                |
| `FORM_UPLOAD_MAX_FILE_SIZE_MB`, `FORM_UPLOAD_ALLOWED_TYPES`                                                          | no       | `4`, `pdf,doc,docx,jpg,jpeg,png,webp` — public form attachments (see below)                 |
| `MAIL_PROVIDER`                                                                                                      | no       | `none` \| `smtp` \| `gmail` \| `sendgrid` (no-op when unconfigured)                         |
| `MAIL_FROM`, `MAIL_FROM_NAME`, `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, `SENDGRID_API_KEY` | no       | Provider credentials                                                                        |
| `NOTIFY_EMAIL`, `CAREERS_NOTIFY_EMAIL`                                                                               | no       | Who is emailed about new submissions                                                        |
| `CONTACT_WEBHOOK_URL`, `CAREER_WEBHOOK_URL`, `FORMS_DEFAULT_WEBHOOK_URL`                                             | no       | CRM webhooks (e.g. GoHighLevel)                                                             |
| `FRONTEND_REVALIDATE_URL`, `FRONTEND_REVALIDATE_SECRET`                                                              | no       | Next.js on-demand revalidation endpoint + shared secret                                     |
| `AIBLOGWRITE_DOMAIN`, `AIBLOGWRITE_SERVER`                                                                           | no       | Enables the AIBlogWrite import                                                              |
| `SEED_ADMIN_EMAIL`, `SEED_ADMIN_PASSWORD`, `SEED_ADMIN_NAME`                                                         | seed     | First super admin (password: ≥ 10 chars, a letter and a number)                             |
| `BUSINESS_DOMAIN`, `BUSINESS_NAMES`, `GEMINI_API_KEY`, `SEARCH_API_KEY`, `GSC_*`, `BING_WEBMASTER_*`, `VISIBILITY_*` | no       | AI / search visibility tracker (see the section below); every key optional                  |

## Folder structure

```
backend/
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
      auth · users · courses · course-categories · blog · pages · page-seo · settings · navigation
      testimonials · gallery · media · contact · career-enquiries · form-submissions · health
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

| Method | Path                         | Auth | Purpose                                                                             |
| ------ | ---------------------------- | ---- | ----------------------------------------------------------------------------------- |
| GET    | `/health`                    | —    | Liveness                                                                            |
| GET    | `/health/ready`              | —    | Readiness (DB connected)                                                            |
| POST   | `/auth/login`                | —    | `{email,password}` → sets `ju_access`/`ju_refresh` cookies; returns user + tokens |
| POST   | `/auth/refresh`              | —    | Rotate tokens (refresh cookie or `{refreshToken}`)                                  |
| POST   | `/auth/logout`               | —    | Clear cookies; `?all=true` revokes all sessions                                     |
| POST   | `/auth/forgot-password`      | —    | Email a reset link (needs mail configured)                                          |
| POST   | `/auth/reset-password/check` | —    | Is a reset token valid                                                              |
| POST   | `/auth/reset-password`       | —    | `{token,password}`                                                                  |
| GET    | `/auth/me`                   | auth | Current user                                                                        |
| PATCH  | `/auth/me`                   | auth | Update own name                                                                     |
| PATCH  | `/auth/me/password`          | auth | Change own password (revokes other sessions)                                        |

### Public website API

| Method | Path                     | Purpose                                                                                                                                                                  |
| ------ | ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| GET    | `/settings`              | Site settings (siteConfig: phones, WhatsApp, email, address, socials, Google reviews, hours)                                                                             |
| GET    | `/settings/custom-code`  | Enabled custom-code snippets `{ placement, code }[]` (placement `head` / `body-start` / `body-end`) for every public page |
| GET    | `/navigation`            | All menus keyed by `header`, `mobile-extra`, `footer`                                                                                                                    |
| GET    | `/navigation/:key`       | One menu                                                                                                                                                                 |
| GET    | `/pages/:slug`           | Page sections (`home`, `about-us`, `courses`, `course-detail`, `medical-foundation`, `international-foundation-year`, `services`, `blog`, `career`, `contact`, `shared`) |
| GET    | `/seo?path=/about-us`    | SEO for a route (derived for `/course/*`, `/blog/*` when no row)                                                                                                         |
| GET    | `/seo/sitemap`           | Sitemap entries (`path`, `lastModified`, `changeFrequency`, `priority`)                                                                                                  |
| GET    | `/courses`               | Course cards; `?featured=true`, `?directory=true`, `?category=`, `?search=`, `?page=&limit=`                                                                             |
| GET    | `/courses/:slug`         | Full course (tabs, curriculum, SEO)                                                                                                                                      |
| GET    | `/courses/:slug/related` | Related courses (`?limit=3`)                                                                                                                                             |
| GET    | `/course-categories`     | Active categories with course counts                                                                                                                                     |
| GET    | `/blog`                  | Published posts; `?tag=`, `?category=`, `?search=`, `?page=&limit=`                                                                                                      |
| GET    | `/blog/tags`             | Tags with counts                                                                                                                                                         |
| GET    | `/blog/:slug`            | Full post (HTML body, SEO)                                                                                                                                               |
| GET    | `/testimonials`          | Published reviews (`?limit=`)                                                                                                                                            |
| GET    | `/gallery`               | Published tiles; `?album=life-at-ju` \| `video-shorts`                                                                                                                  |
| POST   | `/contact`               | Contact form `{fullName,email,phone,subject,note?,terms:true}` (rate limited)                                                                                            |
| POST   | `/career-enquiries`      | Career form `{fullName,email,phone,position?,experience?,message?,cvUrl?,terms:true}` + optional `attachment` (CV)                                                       |
| POST   | `/forms`                 | Generic form `{formKey,formName,fields:[{key,label,value,type?}]}` + optional `attachment`                                                                               |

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

| Method                     | Path                                                                       | Auth   | Purpose                                                                                                             |
| -------------------------- | -------------------------------------------------------------------------- | ------ | ------------------------------------------------------------------------------------------------------------------- |
| GET, POST                  | `/admin/courses`                                                           | editor | List (all, filters) / create                                                                                        |
| GET, PATCH, DELETE         | `/admin/courses/:id`                                                       | editor | Read / update / delete                                                                                              |
| GET, POST                  | `/admin/course-categories`                                                 | editor | List / create                                                                                                       |
| PATCH, DELETE              | `/admin/course-categories/:id`                                             | editor | Update (rename cascades to courses) / delete (if unused)                                                            |
| GET, POST                  | `/admin/blog`                                                              | editor | List (`?status=&source=&search=`) / create                                                                          |
| GET, PATCH, DELETE         | `/admin/blog/:id`                                                          | editor | Read / update / delete                                                                                              |
| POST                       | `/admin/blog/ai/sync`                                                      | editor | Import AIBlogWrite posts as drafts (if configured)                                                                  |
| GET                        | `/admin/pages`                                                             | editor | List pages                                                                                                          |
| GET, PUT                   | `/admin/pages/:slug`                                                       | editor | Read / create-or-replace page                                                                                       |
| PUT, DELETE                | `/admin/pages/:slug/sections/:key`                                         | editor | Replace / remove one section (`{value}`)                                                                            |
| DELETE                     | `/admin/pages/:slug`                                                       | admin  | Delete page                                                                                                         |
| GET, POST                  | `/admin/seo`                                                               | editor | List / create SEO rows                                                                                              |
| GET, PATCH, DELETE         | `/admin/seo/:id`                                                           | editor | Read / update / delete                                                                                              |
| POST                       | `/admin/seo/:id/revalidate`                                                | editor | Ask the frontend to revalidate that route                                                                           |
| GET                        | `/admin/navigation`                                                        | editor | List menus                                                                                                          |
| PUT                        | `/admin/navigation/:key`                                                   | editor | Create or replace a menu                                                                                            |
| DELETE                     | `/admin/navigation/:key`                                                   | admin  | Delete a menu                                                                                                       |
| GET, POST                  | `/admin/testimonials`                                                      | editor | List / create                                                                                                       |
| PATCH, DELETE              | `/admin/testimonials/:id`                                                  | editor | Update / delete                                                                                                     |
| GET, POST                  | `/admin/gallery`                                                           | editor | List (`?album=`) / add item by URL                                                                                  |
| POST                       | `/admin/gallery/upload`                                                    | editor | multipart `files[]` + `album` → media + gallery items                                                               |
| PATCH                      | `/admin/gallery/reorder`                                                   | editor | `{ids:[…]}` sets order                                                                                              |
| PATCH, DELETE              | `/admin/gallery/:id`                                                       | editor | Update / delete                                                                                                     |
| GET, POST                  | `/admin/media`                                                             | editor | Library (`?search=&type=&folder=`) / multipart upload `files[]` (+`folder`,`alt`,`format`,`quality`,`maxDimension`) |
| PATCH, DELETE              | `/admin/media/:id`                                                         | editor | Update alt/folder / delete file                                                                                     |
| POST                       | `/admin/media/folders`                                                     | editor | Create folder `{path}`                                                                                              |
| DELETE                     | `/admin/media/folders?path=&deleteFiles=`                                  | admin  | Delete folder                                                                                                       |
| GET                        | `/admin/contacts`                                                          | admin  | Inbox (`?unread=&status=&search=&page=`)                                                                            |
| GET                        | `/admin/contacts/export.csv`                                               | admin  | CSV export (`?from=&to=&status=`)                                                                                   |
| GET, PATCH, DELETE         | `/admin/contacts/:id`                                                      | admin  | Read / `{isRead,status,adminNotes}` / delete                                                                        |
| GET, GET, GET/PATCH/DELETE | `/admin/career-enquiries`, `/export.csv`, `/:id`                           | admin  | Same as contacts                                                                                                    |
| GET, GET, GET/PATCH/DELETE | `/admin/form-submissions`, `/export.csv`, `/:id`                           | admin  | Same as contacts                                                                                                    |
| GET                        | `/admin/form-submissions/settings`                                         | admin  | Per-form settings                                                                                                   |
| PATCH                      | `/admin/form-submissions/settings/:formKey`                                | admin  | Webhook URL / enabled / notify email                                                                                |
| POST                       | `/admin/form-submissions/:id/resend`                                       | admin  | Re-send the webhook                                                                                                 |
| GET                        | `/admin/stats`                                                             | editor | Dashboard overview numbers (content counts; inbox counts + recent submissions + user count for admin+)              |
| GET                        | `/admin/courses/meta`                                                      | editor | Distinct levels + published/draft totals (list filters). List also takes `level`, `featured`, `sort`                |
| GET                        | `/admin/blog/meta`, `/admin/blog/ai/status`                                | editor | Categories/tags/authors suggestions; `{enabled}` for the AIBlogWrite import. List also takes `category`, `sort`     |
| GET                        | `/admin/seo?type=&locale=&indexable=`                                      | editor | `type` = `page`, `course`, `course-category`, `blog`; `meta.types` has the counts. Rows also carry `hreflang`       |
| GET                        | `/admin/media/:id/usage`                                                   | editor | Records (courses, posts, gallery, SEO, pages, settings ...) that reference a library file                           |
| GET                        | `/admin/form-submissions/forms`                                            | admin  | One row per form: counts (total/new/unread/last) merged with its notify email + webhook settings                    |
| GET                        | `/admin/form-submissions?formKey=`                                         | admin  | Submissions of one form (list + `export.csv` accept `formKey`)                                                      |
| PATCH, POST                | `/admin/{contacts,career-enquiries,form-submissions}/bulk`, `/bulk-delete` | admin  | Bulk `{ids, update:{isRead,status}}` and `{ids}` delete (max 200)                                                   |
| GET, PUT, PATCH            | `/admin/settings`                                                          | admin  | Read / replace / patch site settings                                                                                |
| GET, PUT                   | `/admin/settings/custom-code`                                              | admin  | Read / replace the custom-code snippets `{ customCode: [{ id?, name, placement, code, enabled }] }` (max 30, code max 20000 chars) |
| GET, POST                  | `/admin/users`                                                             | admin  | List / create accounts (lower rank than yours)                                                                      |
| GET, PATCH, DELETE         | `/admin/users/:id`                                                         | admin  | Read / update name-role-active / delete                                                                             |
| PATCH                      | `/admin/users/:id/password`                                                | admin  | Set a password (signs the user out everywhere)                                                                      |

Uploaded files are served from `/uploads/<file>` (outside `/api/v1`); form attachments from `/uploads/forms/<file>`.

## Endpoint groups

All under `/api/v1` (details in the tables above):

- **Health and auth**: `/health`, `/health/ready`, `/auth/*` (login, refresh, logout, forgot/reset password, `/auth/me`)
- **Public content**: `/settings`, `/navigation`, `/pages/:slug`, `/seo` (+ `/seo/sitemap`), `/courses`, `/course-categories`, `/blog`, `/testimonials`, `/gallery`
- **Public forms**: `/contact`, `/career-enquiries`, `/forms` (generic, e.g. `international-foundation-year-application`); optional `attachment` upload
- **Admin content** (editor+): `/admin/courses`, `/admin/course-categories`, `/admin/blog`, `/admin/pages`, `/admin/seo`, `/admin/navigation`, `/admin/testimonials`, `/admin/gallery`, `/admin/media`
- **Admin inboxes** (admin+): `/admin/contacts`, `/admin/career-enquiries`, `/admin/form-submissions` (list, detail, status/notes, CSV export, webhook settings and resend)
- **Admin system** (admin+): `/admin/settings`, `/admin/users`
- **Static files**: `/uploads/<file>` (media) and `/uploads/forms/<file>` (form attachments), outside `/api/v1`

## AI / search visibility tracker

`src/modules/visibility/` tracks whether Join University (`BUSINESS_DOMAIN`, default `joinuniversity.org.uk`, plus
`BUSINESS_NAMES` aliases) appears when customer-style questions are put to AI and search sources. Everything is an admin
endpoint under `/api/v1/admin/visibility`; there is no public endpoint. New collections only: `visibilityquestions`,
`visibilityresults`, `visibilityruns`, `visibilitylocks`, `visibilityusages`, `visibilitysettings` (indexes are built on start).

### Sources

Each is skipped (reported "not configured"), never an error, when its credentials are missing.

| Provider (id)                                                                                      | Env                                                   | What it can tell us                                                                                                                                            | What it cannot                                                                                   |
| -------------------------------------------------------------------------------------------------- | ----------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| Gemini + Google Search grounding (`gemini`)                                                        | `GEMINI_API_KEY`, `GEMINI_MODEL`                      | Whether the grounded API answer names the business or cites its domain, list position when the answer is a clear list, cited URLs, competitors named           | It is the API model, which can differ from the consumer Gemini app                               |
| Brave Search API (`brave`)                                                                         | `SEARCH_API_KEY`                                      | Organic rank (1-20) of the business domain for the tracked keyword, competing domains                                                                          | Says nothing about AI assistants or Google rankings                                              |
| Google Search Console (`gsc`)                                                                      | `GSC_SITE_URL`, `GSC_CLIENT_EMAIL`, `GSC_PRIVATE_KEY` | First-party clicks, impressions, CTR and average position (last 28 days, queries containing the keyword). Service-account auth (add its email to the property) | Not an answer source; no competitors or AI-answer data; OAuth user credentials are not supported |
| Bing Webmaster Tools (`bing`)                                                                      | `BING_WEBMASTER_API_KEY`, `BING_WEBMASTER_SITE_URL`   | The same first-party metrics from Bing (`GetQueryStats`, last 90 days, cached 15 min per process)                                                              | The key only works for sites verified in that account; not an answer source                      |
| Consumer assistants (ChatGPT, Claude, Perplexity, Copilot, Google AI Overviews, Gemini app, other) | none                                                  | **Manual entry only** (`source: "manual"`): a person observes the answer and records it via `POST /results/manual`. These sites are never scraped or automated | -                                                                                                |

Search Console and Bing are impression data: they are reported per provider and excluded from the overall "answer"
mention rate and share of voice. **Traffic:** this app does not record referral visits or AI-crawler requests (only form
submissions store a user agent), so there is no traffic metric; the overview says `trafficMetrics.available: false`.
Crawler hits or referrals must never be mixed with answer mentions.

### Parsing

`parsing/*` are pure functions with fixtures in `__tests__/fixtures`. URLs and domains are lower-cased and stripped of
protocol, `www.`, ports, fragments, trailing slash and tracking params (utm\_\*, gclid, fbclid...); hosts are compared in
punycode; subdomains of the business domain count, look-alikes (`notjoinuniversity.org.uk`) do not. A citation or result on
the business domain counts as visibility. Names match case-insensitively; aliases of 4 characters or fewer (`JU`) match
case-sensitively and not as a company suffix (`Acme JU`). The position comes from the first line of a numbered (printed
number, must run 1..n) or bulleted (order) list item; it is `null` when the business is in several items or lists, only in an
item's description, in a list that does not start at 1 or has gaps, or in no list. A position is never guessed. The average
position ignores nulls and is `null` (`"n/a"`) when there are none, and is only averaged per provider (a list rank, an
organic rank and a Search Console average position are different things). Share of voice = business mentions / (business
mentions + competitor appearances) over the latest check per question and provider.

### Runs and reliability

`POST /runs` starts a run in the background (202). A run has `status` (`queued|running|paused|completed|failed|interrupted|cancelled`),
progress counts, `currentTask`, sanitised `errors`, timestamps and `pending` (remaining question/provider pairs).

- **Overlap:** one DB lock document (atomic `findOneAndUpdate`, expiry + heartbeat every `VISIBILITY_LOCK_TTL_SECONDS/3`) stops
  overlapping runs across instances: 409 `CONFLICT` with `details.code: RUN_IN_PROGRESS`.
- **Calls:** `AbortController` timeout (`VISIBILITY_REQUEST_TIMEOUT_MS`), up to `VISIBILITY_MAX_RETRIES` retries with exponential
  backoff for 429/5xx/network errors (Retry-After honoured, capped at 60 s), per-provider minimum delay (Gemini 4 s, Brave 1.1 s).
- **Bad credentials / 4xx:** never retried. The provider is dropped for the rest of the run with a message such as
  `Gemini API key rejected - check GEMINI_API_KEY`.
- **Quota:** daily/monthly counters per provider (UTC windows; defaults Gemini 400/day, Brave 2000/month, GSC 1500/day,
  Bing 200/day; override with `VISIBILITY_QUOTA_LIMITS`). When a quota is used up, or a provider keeps answering 429, the run is
  `paused` (`pauseReason: quota`, `resumeAfter`) with its work still pending.
- **Pause / resume / cancel:** pause stops after the current check; resume continues only the pending pairs (a unique
  `runId + question + provider` index also prevents duplicates); cancel clears the pending work.
- **Restart:** a `running` run whose heartbeat expired is marked `interrupted` (scheduler tick, run request or status read) and can be
  resumed. On shutdown a running run stops after its current check.

### Schedule

Off unless `VISIBILITY_SCHEDULE_ENABLED=true`: weekly on `VISIBILITY_SCHEDULE_DAY` at `VISIBILITY_SCHEDULE_HOUR` in
`VISIBILITY_SCHEDULE_TIMEZONE` (DST aware; default Monday 06:00 Europe/London). `PUT /schedule` changes or switches it off at
runtime (stored in the DB, overrides env). A small in-process scheduler (no cron dependency, tick every 60 s) claims the weekly
slot atomically in the DB so only one instance starts it (only within 6 hours of the slot), resumes quota-paused runs once their
reset time has passed (when the schedule is on) and recovers stale runs.

### Secrets

Keys come only from env. They are never returned (provider status lists env variable _names_ only), are sent in headers where the
provider allows it (Bing's API requires a query parameter), and are scrubbed from stored and logged error text (`redact.ts`, plus
pino redact paths). Raw provider error bodies are never stored.

### Endpoints

`/api/v1/admin/visibility`, behind `requireAuth` + `editor`; everything except manual entry also needs `admin`.

| Method    | Path                                    | Role   | Purpose                                                                                                                                                                                                                                 |
| --------- | --------------------------------------- | ------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| POST      | `/results/manual`                       | editor | Record a human-observed answer (`questionId`, manual `provider`, optional `checkedAt`, `mentioned`, `position`, `answerText`, `citations`, `competitors`); mention, position and competitors are derived from `answerText` when omitted |
| GET       | `/overview`                             | admin  | Counts, provider status + quota, last run, overall and per-provider mention rate, schedule, traffic note                                                                                                                                |
| GET       | `/providers`                            | admin  | Configured-ness (env names only), pacing and quota status                                                                                                                                                                               |
| GET, PUT  | `/schedule`                             | admin  | Effective weekly schedule + `nextRunAt`; `PUT {enabled?, dayOfWeek?, hour?, timezone?}`                                                                                                                                                 |
| GET, POST | `/questions`                            | admin  | List (`?isActive=&topic=&search=&page=&limit=`) / add (max 200 questions, 10-300 characters each)                                                                                                                                       |
| PATCH     | `/questions/:id`                        | admin  | Edit, activate / deactivate (`{isActive}`)                                                                                                                                                                                              |
| POST      | `/questions/seed-starter`               | admin  | Insert the starter set **only if there are no questions** (idempotent, otherwise a no-op)                                                                                                                                               |
| GET       | `/questions/:id/history`                | admin  | Results over time (`?provider=&from=&to=&page=&limit=`)                                                                                                                                                                                 |
| GET       | `/runs`, `/runs/current`, `/runs/:id`   | admin  | Recent runs / active-or-latest run / run detail with pending work                                                                                                                                                                       |
| POST      | `/runs`                                 | admin  | Start a run `{providers?, questionIds?}` (409 if one is running, 400 if nothing is configured)                                                                                                                                          |
| POST      | `/runs/:id/pause`, `/resume`, `/cancel` | admin  | Pause after the current check / continue pending work / cancel                                                                                                                                                                          |
| GET       | `/reports/latest`                       | admin  | Latest result per question x provider + per-provider summary (`?provider=`)                                                                                                                                                             |
| GET       | `/reports/trends`                       | admin  | Weekly buckets (Monday, UTC) of mention rate / average position (`?weeks=1-52&provider=`)                                                                                                                                               |
| GET       | `/reports/competitors`                  | admin  | Most commonly named competitors (`?limit=&provider=`)                                                                                                                                                                                   |

Starter questions are inserted by that explicit admin call, never by the main seed or at startup, so a shared database is
untouched until an admin asks. `npm test` runs the tests (Vitest; every provider is mocked, no database, no network).

### Connections (provider credentials managed from the dashboard)

Admins (`admin` / `super_admin`) can enter the visibility provider credentials in **AI Visibility > Connections** instead of editing `.env`: Gemini, Brave Search, Google Search Console, Bing Webmaster Tools, plus the business domain/names.

- **Storage:** collection `integrationsecrets`, one document per field, encrypted with AES-256-GCM (`node:crypto`; provider and field are authenticated data, so a ciphertext cannot be moved to another field). Plaintext is never stored, logged or returned: the API exposes only `configured`, a masked hint (last four characters), `source` (`database` | `env` | `none`), `updatedAt` and `updatedBy`. Audit logs record who changed which field names, never values.
- **Key:** set `SETTINGS_ENCRYPTION_KEY` to 32 random bytes, base64 (`node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"`). If it is unset in development a key is derived from `JWT_ACCESS_SECRET` (HKDF) with a warning; in production saving is refused until it is set. Do not change it once credentials are saved (they would become unreadable and fall back to the env values; re-enter them).
- **Resolution:** adapters use the saved database value first, then the env variable (`GEMINI_API_KEY`, `GEMINI_MODEL`, `SEARCH_API_KEY`, `GSC_*`, `BING_WEBMASTER_*`, `BUSINESS_DOMAIN`, `BUSINESS_NAMES`). Values are cached for about 30 seconds and reloaded immediately after a save/remove.
- **Endpoints** (`/api/v1/admin/visibility/connections`, admin+): `GET /` list, `PUT /:provider` save (`{ "values": { "apiKey": "..." } }`; omitted/empty secret = unchanged, empty non-secret = cleared), `DELETE /:provider` remove saved values (the env fallback stays), `POST /:provider/test` one minimal real request through the adapter (10 s timeout, counts as one call against the quota). `:provider` is `gemini | brave | gsc | bing | business`.

## Seed data

`seed/data/` has one JSON array per collection. Regenerate with `npm run seed:extract` (reads `../frontend/src/content`,
fetches the live WordPress site with a generic user agent, never downloads images: image fields reference the
frontend's `/images/...` paths; blog posts without a local image keep their live WordPress image URL, and courses that
the frontend does not curate have no image).

| File                     | Collection         | Key                   | Records | Notes                                                                                                      |
| ------------------------ | ------------------ | --------------------- | ------- | ---------------------------------------------------------------------------------------------------------- |
| `site-settings.json`     | `sitesettings`     | `key`                 | 1       | contact details, socials, registration line, hours, Google reviews summary (rating, count, profile avatar) |
| `navigation.json`        | `navigations`      | `key`                 | 3       | header (incl. NCUK Foundation), mobile-extra, footer (legal links point at the new pages)                  |
| `course-categories.json` | `coursecategories` | `slug`                | 10      | with description + SEO                                                                                     |
| `courses.json`           | `courses`          | `slug`                | 191     | all 190 live courses + 1 frontend-only; tabs, quick facts, fees, level, live SEO                           |
| `blog-posts.json`        | `blogs`            | `slug`                | 96      | 95 live posts + 1 frontend card with no live article (draft)                                               |
| `pages.json`             | `pages`            | `slug`                | 15      | home ... contact, IFY application, privacy/cookies/legal-disclaimer (full text in `legalDocument`), shared |
| `page-seo.json`          | `pageseos`         | `pageSlug` + `locale` | 309     | 13 static pages, 191 courses, 10 course categories (`/courses/category/<slug>`), 95 posts                  |
| `testimonials.json`      | `testimonials`     | `key`                 | 10      | the Home page's Google reviews (name, avatar path, ISO date, text, rating, source)                         |
| `gallery.json`           | `galleryitems`     | `key`                 | 21      | 17 "Life at JU" photos + 4 video shorts                                                                   |

Course slugs are the live URL slugs. The 36 courses the frontend curates keep the frontend slug (5 differ from the live
slug; their live page is in `liveUrl` for redirects). Course and static-page SEO (title, description, robots) comes from
the live pages' `<head>`; pages that are `noindex` on the live site stay `robotsIndex: false` (edit them in the admin
SEO screen to publish). Where a live meta description names a different course, the course name is corrected.

The super admin comes from `SEED_ADMIN_EMAIL` / `SEED_ADMIN_PASSWORD` (never stored in files).

### Seeding a fresh database

```bash
cp .env.example .env            # DATABASE_URI, DB_NAME, JWT secrets, SEED_ADMIN_*
npm run seed:validate           # offline schema check
npm run seed                    # creates collections + unique indexes, upserts all content, creates the super admin
npm run seed                    # (optional) run again: counts stay the same
npm run dev                     # or: npm run build && npm start
```

Indexes (unique slug/key lookups, `pageSlug+locale`, text search on courses, ...) are created by the seed script and again
when the API starts (`autoIndex`).

## Analytics: page-wise unique visitors

`src/modules/analytics` is cookieless: `visitorId = sha256(daily salt + IP + UA)`, no IP is stored, sessions last 30 minutes.
Per page (`/admin/analytics/pages`, `entry-pages`, `report`, CSV `kind=pages`):

- `pageviews`: every load, reloads and revisits included.
- `uniqueVisitors` (alias `visitors`): distinct `visitorId` that viewed the page. Home, About, Home by one visitor gives Home 2 views and 1 unique visitor.
- `uniquePageviews`: distinct (session, page) pairs (Matomo style).
- `entries`: sessions that started on the page. `avgTimeMs`: mean visible time from engagement beacons.

The site total (`overview.current.visitors`) is distinct across the whole site, not the sum of the per-page uniques.
Limit: the id rotates every UTC day and there is no cookie or stored id, so over a multi-day range a returning person
counts once per day. Paths are lower-cased with trailing slashes and `utm_*`/query removed so `/about-us` and `/About-Us/` merge.
Aggregation: `$group` on `{path, visitorId}`, then roll up per path (`analytics.pages.ts`, index `type, path, visitorId, ts`).
