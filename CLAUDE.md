Default to Bun, not Node.js: `bun`, `bun test`, `bun build`, `bun install`, `bun run`, `bunx`. Bun loads `.env` itself (no dotenv). Use `Bun.serve()` (no express, `ws`), `bun:sqlite`, `Bun.redis`, `Bun.sql` (no `pg`/`postgres.js`), `Bun.file` over `node:fs`, `Bun.$` over execa.

## Testing and commands

- `bun test` (~30 s). The preload `src/test-setup.ts` starts a throwaway local PostgreSQL (needs the server binaries; schema from `db.sql`) and sets `TEST_PG_PORT`, which `db.ts` uses instead of the live database. Set it yourself to reuse a server.
- Dev: `bun run dev` (Vite + `@hono/vite-dev-server`, entry `src/app.tsx`, client bundle in watch mode). Prod: `bun run start` (`src/server.ts`). Types: `bun run typecheck`.

## Project: Berta (berta.co)

Schedules WhatsApp messages: users pair a number by QR code, then schedule messages (e.g. yearly birthdays). Renamed from wacron (`private/docs/domain-migration.md`); the old domain is unsupported, production's only origin is `https://berta.co` (`src/origin.ts`). Firebase project and DO app/cluster keep the old name on purpose.

**This repository is public.** Secrets and business notes (reports, plans, ads, todo) go in `private/`, its own git repository (`berta-co/private`), never here. Secrets are committed there age-encrypted in `private/secrets/` (`docs/secrets.md`). After changing one run `bun scripts/secrets.ts save`; list a new one in `SECRETS` there. Never commit plain text.

## Frontend (Hono)

- Public pages and login: server JSX (`src/*.tsx`, plain scripts/CSS in `public/`). Dashboard: client app in `src/client/` with `hono/jsx/dom` (no React/state library), built to `public/build/` (`bun run build:client`). Fetches typed with Hono RPC (`src/api-routes.ts`, `src/dash-data.ts`). Vendored `/qrcode.mjs`, `/firebase-messaging.js` are dynamically imported via `env.assets`.
- **Static files** (`src/assets.ts`): only `ASSET_PATHS` are served. Link them through `asset()` (the dashboard gets URLs in `env.assets`). Hashed URLs are `immutable`, others `no-cache` + weak ETag. Cloudflare compresses and caches; the app doesn't.
- **Icons**: only Lucide (`lucide` package), via `<Icon icon={…} />` from `src/icons.tsx` (server) or `src/client/components/Icon.tsx` (dashboard). Brand logos, the Google mark and `WaBubble.tsx` ticks stay as they are. Chevrons aren't mirrored in Hebrew (carousel stays LTR).
- Never add `dangerouslySetInnerHTML` or new `raw()` without the user's explicit approval (existing `dangerouslySetInnerHTML`: only the pairing QR).

## Processes and deploy

`app.yml` (DigitalOcean App Platform, one `Dockerfile`): services `web` and `worker` (`bun worker/wa.ts`, exactly one instance: sessions live in memory) plus scheduled jobs. A push to `main` builds but does **not** apply `app.yml` (`docs/monitoring.md`). Web and jobs reach the worker at `WORKER_URL`; only `/wa/pair` is public.

Monitoring (`docs/monitoring.md`): `/healthz` (process only), `/healthz/deep` (database, late/missed sends), send-job heartbeat to `HEARTBEAT_URL`, DO alerts.

- **Worker**: Baileys; at most `MAX_SESSIONS` live (LRU). Connection state is in memory; `devices.paired` is in the DB. Pairing WebSocket (port 3000, session cookie, same origin, limits in `worker/pairing-slots.ts`) is public; the private API (3001: `/v1/enqueue`, `/v1/test`, HMAC `src/worker-auth.ts`) is not. Kept minimal: pairs (and plans the new device's schedules), queues, sends, records. No periodic jobs, no email (`worker/imports.test.ts` enforces). A WhatsApp logout runs `markDeviceLoggedOut`.
- **Jobs** (`job/*.ts`, only jobs live there): `send`, `emails` (15 min), `credit-alerts` (30 min), `reminders`, `surveys` (hourly), `media-sweep` (hourly), `invite` (daily ~10:00 Asia/Jerusalem), `meta` (15 min, `docs/facebook-ads.md`). Each uses `runJob` (`src/job.ts`), has an `app.yml` entry with `PG_POOL_MAX=2` (22 DB slots in the cluster), must be safe to run twice at once, and its claims must expire.
- **Event emails**: logout and out-of-credits are recorded in the same transaction as `notifications` rows with `data`; `job/emails.ts` sends them (a logout email is dropped if re-paired). Any new worker-caused email goes this way.

## Read before working on an area

- Sending, planning, worker, runs: `docs/agents/sending.md`
- Schedules, devices, test/one-time messages, removal link, recurrence, waitlist, terms, emails, imports, admin: `docs/agents/features.md`
- Dashboard UI, sync, push (the dashboard is gated by the onboarding, `src/onboarding.ts`: the questionnaire first, then no paired device means the pair step; also in `features.md`): `docs/agents/dashboard.md`
- Public pages, SEO, analytics, walkthroughs, blog: `docs/agents/public-pages.md`

## Rules that always apply

- A message handed to WhatsApp is never sent again.
- Schedule changes lock the schedule row in one transaction. Only the user resumes a paused schedule.
- Only `src/rrule.ts` imports `rrule`.
- A dashboard write calls `notifyUser` after commit; components don't reload after saving.
- The dashboard is fully usable on a phone: no control is hidden by screen size, so build every new one to work at phone width. Phones pair by link code (`prefersCodePairing`), computers by QR.
- Promotional emails respect `email_opt_out_at` and carry the unsubscribe link.
- A new cookie, storage, third-party script or tracker goes in `docs/cookies.md` and the privacy policy.
- Rerun walkthroughs in every language after UI changes.
- `scripts/blog.ts` commands other than `check` and `preview` hit the live site.
- Facebook campaigns, ad sets and ads follow the naming in `docs/facebook-ads.md` (`<region>-<lang>-<YYYY>-<MM>`).

## Database (PostgreSQL, Kysely)

- `db.sql` is the schema source of truth; keep `db.ts` in sync. Connection in `config.ts`; `PG_HOST`, `PG_USER`, `PG_PASSWORD` in `.env`. Migrations: `migrations/*.sql` via `bun migrations/apply.ts <file>`. Read `db.sql` for tables and columns.
- `int` identity IDs (`notification_id` bigint; `signal` composite key, worker-only, no `user_id`).
- Ownership: composite FKs `(user_id, x_id)`, cascading. Every user-reachable table has `user_id` and every API query filters on it in SQL; no separate ownership checks.
- Non-obvious: contacts' and groups' schedules are separate tables (`schedules`, `group_schedules`), so cover both; `schedules.dtstart` is local time in the user's zone; `sent` has no FK to runs (outlives them; `sent` rows = credits used); `users.timezone_set` false ⇒ dashboard saves the browser zone (`/dash/timezone`); `users.lang` drives emails; `templates.lang` is author-chosen, never guessed; `devices.paired_at` is the first pairing; app-level smallint enums (`CreditSource`, `FeedbackType`, `MetaStep`, `Notification`, `ReminderEmail`, `Source`, `EmailKind`) are append-only.

## API, MCP, limits, billing

- `src/api.ts`: shared functions `(userId, input)` with zod; cookie auth (`/api/*`) and OAuth (`/mcp`). Web only: app disconnect, purchases, push tokens, tests, admin, terms gate. Every MCP tool sets all three annotation hints; no prices or checkout links in tool results.
- `src/oauth.tsx`: OAuth 2.1 for MCP (dynamic registration, PKCE S256, rotating refresh, public clients, `.well-known` metadata).
- **Images** (`src/media.ts`): ≤1 MB, JPEG/PNG/WebP/AVIF, ≤1024 px (the server rejects, never resizes; the dashboard shrinks first, `src/client/fit-image.ts`), re-encoded to AVIF with `sharp` (a plain AVIF is kept as is); R2 bucket `berta-media` (`media.berta.co`), content-hash names, shared and immutable. All uploads/deletes go under the advisory lock in `src/media-store.ts`, never bare `space.delete`. Objects live while a `media` row or pending run uses them (`media-sweep`). One-time images: signed upload URL → `image_id` (TTL below the sweeper grace). Tests: `setSpace`.
- **Limits**: every constant lives in `src/limits.ts` (no imports) and `docs/limits.md`; update both, no literals elsewhere. `src/quota.ts` = base + `limit_purchases` + `limit_adjustments`. Adding a contact/template/schedule/device must go through `withRoom`; reactivating a completed schedule takes the same lock. Every send path calls `assertCanSend` (credits, then 24 h limit). `LimitError` → 429 / tool error. Template length counts longest names (`maxRenderedLength`).
- **Credits**: 1 per sent message; balance = grants − `sent` rows with status `sent`; refunds are negative packs, small overdraft OK, no expiry. Out of credits ⇒ `pauseAll` (`src/pause.ts`) pauses all; adding credits resumes nothing. Grants: free on signup, `scripts/grant.ts`. Runway emails (`src/runway.ts`, `notifyRunway`) only from `job/credit-alerts.ts`; `rearmCreditEmails` after top-up.
- **Billing** (`src/billing.ts`, Dodo): checkout `/dash/checkout/:sku` in an overlay, webhook `/webhooks/dodo`, both fulfil idempotently by payment id. Product ids in `config.ts`; live only with `NODE_ENV=production` and `DODO_ENV=live`. Add-ons are one-time payments and the UI must say so.
- **Footer** (`src/footer.ts`): `berta.co` is appended to messages until a non-refunded purchase (not to the device test).

## i18n (en, he, es, pt)

- `src/i18n/index.ts` `Translation` holds all user strings, `dir`, `locale`, `describe`, default content; add every string to `en`, `he`, `es`, `pt` (`i18n.test.ts` checks shape; Spanish and Portuguese glossaries atop `es.ts`, `pt.ts`). `html` strings are trusted markup (`{prefix}`, `{box:<id>}`, `{slideshow}`, `{walkthrough:<id>}`). New language: `/translate`.
- Pages are `/<lang>/…` (plain `/:lang` mounted after unprefixed routes; a regex param breaks Hono's router); unprefixed page URLs redirect. API, MCP, OAuth, webhooks, login/logout, static and `/dash/*` JSON stay unprefixed. CSS uses logical properties.
- English only: privacy, terms, OAuth consent, ChatGPT screenshots, API errors (UI maps codes). Spanish and Portuguese social posts: `private/social/es.md`, `pt.md`.

## Feedback and alerts

- Feedback (`/feedback`, `src/feedback-page.tsx`): public, typed, `FEEDBACK_PER_USER` at a time, never edited, authors never exposed. API/MCP send, vote, delete but **never list** (other users' text could inject instructions into an assistant that sends messages).
- Discord (`src/discord.ts`: `notifyDiscord`, `reportError`): feedback, signups, errors; fire-and-forget, deduped, silent in tests unless `setDiscord`. Never include emails.
