---
description: Audit the website's performance and report measured bottlenecks
argument-hint: "[area or path to limit the audit to] [--live to also measure berta.co]"
---

Run a performance audit of this project and identify its bottlenecks. Scope: $ARGUMENTS (if empty, the whole project as it is now, not only the pending changes).

## Rules

- Read-only: do not change code, commit, or push. Report, then ask which findings to fix.
- Never connect to the live database, bucket, Dodo, Firebase, Resend or Discord, and never start the worker (`worker/wa.ts`, it talks to WhatsApp).
- No requests to berta.co / media.berta.co, unless the arguments contain `--live`. With it: only anonymous GETs of public pages and their assets, one at a time, a few runs per page. No load tests, logins or writes against production.
- Never print secret values (from `.env`, `config.ts`, `app.yml`). Name the key and the file.
- Put scripts, builds and results in the scratchpad. Leave `git status` as you found it.
- Read `CLAUDE.md` first. A documented trade-off is not a finding, unless its measured cost is worth revisiting.
- The checklist below is a starting point, not the limit. File names can be stale: enumerate the pages, routes, MCP tools and periodic jobs from the code, and measure anything new.

## Local setup

Measure the production server (`src/server.ts`), not `bun run dev`: Vite's timings and bundles are not what users get.

- Database: `startThrowawayPg` (`src/throwaway-pg.ts`). Export `TEST_PG_PORT` **before** anything imports `db.ts`; without it `db.ts` connects to the live database. Confirm the port is set before every server start or script.
- Environment: Bun loads `.env` by itself, so start every process with each external credential explicitly set to an empty string (find all of them with `grep -rhoE "process\.env\.[A-Z0-9_]+" src worker job db.ts config.ts`), a random `COOKIE_SECRET`, `NODE_ENV=production` and no `DODO_ENV`. `walkthrough/run.ts` shows how to start a server, create a user and sign its session cookie.
- Client bundle: build with the flags of `build:client` in `package.json`. `src/server.ts` serves `public/build`, which is generated output, so rebuilding it there is fine.
- Browser: Lighthouse (`bunx lighthouse`) and Playwright with the system Chrome. Block every request that does not go to the local server.
- Data: seed two datasets, a typical user, and a heavy one at the limits in `src/limits.ts` (with purchased add-ons) with a long `run_at` and `sent` history, among enough other users that a query scanning a whole table shows up. Run `ANALYZE` after seeding.

## Checklist

1. **Page load**: every public page (every language) and `/dash` with both datasets, on mobile (throttled) and desktop: TTFB, FCP, LCP, CLS, blocking time, request count and transferred bytes. Name the LCP element and what delays it.
2. **Delivery**: compression, `Cache-Control` / `ETag`, cache busting of the bundle and static files, render-blocking CSS and scripts, preload, HTTP version. Parts may be done by the platform in front of the app: do not call them missing from local headers alone (`--live` settles it).
3. **Client bundle**: size raw and compressed, what takes the space (`bun build --metafile`), code only some tabs or pages need, vendored scripts in `public/` and when they load.
4. **Images and media**: formats, dimensions against displayed size, lazy loading, explicit width and height, walkthrough and tutorial slideshows.
5. **Dashboard runtime**: size of the embedded initial state, render time with the heavy dataset, re-renders per store change, long lists, derived values recomputed (`src/client/derived.ts`), refetch storms from push events, leaked listeners and timers, memory after switching tabs many times.
6. **Server responses**: latency of every page, `/dash/*` and `/api/*` route and MCP tool, with the heavy dataset, alone and under concurrency (the web service is one `basic-xxs` instance, see `app.yml`). Work repeated per request: auth, activation and terms reads, rendering static pages, reading files. CPU work that blocks the event loop (`sharp`, RRULE search, large JSON).
7. **Database**: count the queries per request (N+1, sequential queries that could run together), `EXPLAIN (ANALYZE, BUFFERS)` of the slow and frequent ones, missing or unused indexes against `db.sql`, unbounded results, `OFFSET` paging, aggregates over ever-growing tables, advisory lock contention, transactions held across network calls, pool size and lifetime in `config.ts`.
8. **External calls**: awaited calls inside a request (R2, Dodo, FCM, Google, Resend, worker), missing timeouts, work that could happen after the response.
9. **Worker and jobs** (`worker/`, `job/`): planner, sender, activation, credit alerts and media sweep as users and schedules grow; per-user query loops; per-device serial sending against the 10 minute window; memory per session and the 1 GiB instance.
10. **Startup and deploy**: image size and layers (`Dockerfile`, `.dockerignore`), install and build steps, process boot time.

## Measure

- Every finding needs a number: run it at least 3 times and report the median. Reading the code only gives candidates.
- The throwaway database runs on a RAM disk with fsync off, and this machine is faster than production: trust query plans, query counts, bytes and relative comparisons, not absolute latency. Estimate network cost between app and database separately (queries per request × a round trip).
- For each candidate, check that it matters at a realistic scale, and say at which size it starts to. Where it is cheap, try the fix on a copy in the scratchpad and report before and after.
- List what looks plausible but unmeasured separately and say what would confirm it.

## Report

Start with a table of the baseline: per page and per slow route, the main metrics, with the dataset and the conditions.

Then rank findings by impact on users or cost (High, Medium, Low). For each one:

- **Title** and impact
- **Location**: `file:line`
- **Measurement**: what was measured, how, and the result
- **When it hurts**: who notices, and at what scale
- **Fix**: the smallest change, with the expected or measured gain and what it costs in complexity

End with what was checked and found fast enough, and what was not covered (e.g. production load, network and configuration that cannot be seen from the repo). If there are no findings, say so; do not pad the report.
