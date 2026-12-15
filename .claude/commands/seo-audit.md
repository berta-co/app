---
description: Audit the site's SEO, including Google Search Console, and report verified findings
argument-hint: "[page or area to limit the audit to] [--live to also check berta.co]"
---

Run an SEO audit of this site's public pages. Scope: $ARGUMENTS (if empty, every public page in every language, as the code is now, not only the pending changes).

## Rules

- Read-only: do not change code, commit, or push. Report, then ask which findings to fix.
- Never connect to the live database, bucket, Dodo, Firebase, Resend or Discord, and never start the worker (`worker/wa.ts`, it talks to WhatsApp).
- No requests to berta.co / media.berta.co, unless the arguments contain `--live`. With it: only anonymous GET/HEAD requests for public URLs, one at a time. No logins, writes, load tests, or submissions to search engines and third-party SEO tools.
- Web searches (search engine guidelines, how competitors rank, keyword research) are allowed. Never put secrets, user data or anything from the code that is not public into a query.
- Google Search Console is the one authenticated service to use, read-only (see below), with or without `--live`. Ask before any write (sitemap submission or removal, anything under another scope); never request indexing.
- Search Console data is private: keep the raw exports in the scratchpad; only the report (in `docs/`, uncommitted) may quote it. Web searches may use general search terms, not exported rows.
- Never print secret values (from `.env`, `config.ts`, `app.yml`, the Search Console key or its tokens). Name the key and the file.
- Put scripts, builds and raw results in the scratchpad. The only file you create in the repo is the report (see Report); don't commit it, and leave the rest of `git status` as you found it.
- Read `CLAUDE.md` and `docs/domain-migration.md` first. A documented trade-off is not a finding, unless its search cost is worth revisiting.
- The checklist below is a starting point, not the limit. File names can be stale: enumerate every route that serves HTML or a crawler-facing file from the code, and audit anything new.

## Local setup

Check the HTML the production server (`src/server.ts`) really sends, not the JSX.

- Database: `startThrowawayPg` (`src/throwaway-pg.ts`). Export `TEST_PG_PORT` **before** anything imports `db.ts`; without it `db.ts` connects to the live database. Confirm the port is set before every server start or script.
- Environment: Bun loads `.env` by itself, so start every process with each external credential explicitly set to an empty string (find all of them with `grep -rhoE "process\.env\.[A-Z0-9_]+" src worker job db.ts config.ts`), a random `COOKIE_SECRET`, `NODE_ENV=production` and no `DODO_ENV`.
- Host: in production mode the origin and redirects follow the request's host (`src/origin.ts`), so send `Host` as `berta.co` and `www.berta.co`.
- Crawl from `/` following links, with no cookies, and again with a `lang` cookie and different `Accept-Language` headers. Save each URL's status, headers and HTML. Compare the crawled set with the routes in the code to find orphan and unintended pages.
- Browser: Lighthouse (`bunx lighthouse`) and Playwright with the system Chrome. Block every request that does not go to the local server.

## Search Console

What Google actually does with the site, next to what the code serves.

- Access: service account key at `~/.config/berta/search-console.json` (`docs/secrets.md`), property `sc-domain:berta.co`. Sign a JWT with `node:crypto`, scope `https://www.googleapis.com/auth/webmasters.readonly`, and exchange it at the key's `token_uri`; plain `fetch`, no new dependency, script in the scratchpad, run with `bun --no-env-file`.
- If the key is missing or a call fails, say so with the error, mark this part as not covered and do the rest.
- **Property** (`GET https://www.googleapis.com/webmasters/v3/sites`): the property and permission level.
- **Sitemaps** (`GET .../sites/<encoded property>/sitemaps`): whether `https://berta.co/sitemap.xml` is submitted, when it was last downloaded, errors, warnings. An empty answer means none is submitted.
- **Performance** (`POST .../sites/<encoded property>/searchAnalytics/query`): the last 16 months, and the last 28 days against the 28 before. Totals by `date`, then `query`, `page`, `country`, `device`, `searchAppearance` (on its own) and `query` + `page`; page with `rowLimit` and `startRow`. Also `type: "image"` and `"video"`. Look for: queries with impressions and low CTR for their position, positions about 5-20, queries no page answers, several pages competing for one query, a page ranking in the wrong language or country, brand queries (Berta, wacron, Hebrew spellings) against the rest, drops over time. Rows are partial (anonymized queries are left out, recent days are not final), so rows do not add up to totals.
- **URL inspection** (`POST https://searchconsole.googleapis.com/v1/urlInspection/index:inspect`): every URL in the local sitemap, plus URLs that show up in performance data or should not be indexed (unprefixed pages, `www`, dashboard, login), within the quota (2000 a day). Report coverage state, last crawl, fetch, robots and indexing state, Google's canonical against the declared one, referring URLs and rich result issues.
- It describes the deployed site, which may be behind the code: before calling a difference a bug, check which version Google saw (`lastCrawlTime`, `git log`).
- Little or no data is a result (new domain, nothing indexed yet), not a reason to guess. Do not draw conclusions from a handful of impressions without saying how few.
- Not in the API (Page indexing and Core Web Vitals reports, links, manual actions, security issues, crawl stats, removals): list them for the user to check in the web interface, and use any export they give.

## Checklist

1. **Crawling**: `robots.txt`, XML sitemap (and `hreflang` in it), status codes, real 404s (no soft 404s, unknown languages and paths), crawl traps, what a crawler without cookies or JavaScript sees.
2. **Indexing**: which URLs can be indexed and which should be (dashboard, waitlist, login, OAuth, removal links, `/dash/*`, `/api/*`, uploads): `noindex` / `X-Robots-Tag`, and no page both blocked in `robots.txt` and relying on `noindex`.
3. **Canonicalization and duplicates**: `rel=canonical`, one URL per page (trailing slash, case, query strings, unprefixed pages), `www`, HTTP to HTTPS, redirect status codes and chains.
4. **International** (`src/i18n`, `src/app.tsx`): `hreflang` completeness, reciprocity, self reference, `x-default`; language redirects based on cookie or `Accept-Language` (status code, `Vary`, whether a crawler can reach every language, caching by Cloudflare); `lang` and `dir`; untranslated pages served under a Hebrew URL.
5. **Titles and snippets**: per page and language, unique `<title>` and meta description, length, whether they say what the page offers; Open Graph and Twitter tags, share image size and format, link previews in WhatsApp.
6. **Structured data**: which schema.org types fit (e.g. `Organization`, `WebSite`, `SoftwareApplication`, offers on pricing, breadcrumbs), JSON-LD validity, and that it matches the visible content. No invented ratings or reviews. A fix must not need new `raw()` markup without the user's approval (see `CLAUDE.md`).
7. **Content**: one descriptive `h1` per page, heading order, thin or duplicate pages, search intent and the terms people use (in each language) against what the pages say, missing pages worth writing, `alt` text, text that exists only in images, slideshows or JavaScript.
8. **Links**: internal linking and anchor text, broken links and anchors (including guide sections), `rel` on external and user-generated content (the feedback page).
9. **Page experience**: mobile usability, Core Web Vitals (LCP, CLS, INP) of public pages on throttled mobile, render-blocking files, image size and dimensions, compression and caching. For deeper performance work point to `/performance-audit`.
10. **Brand and discovery**: the rename from wacron to Berta (leftover names, favicon, logo, site name), favicon and app icons, `llms.txt` and access for AI crawlers.
11. **Only with `--live`**: the real `robots.txt` (Cloudflare may add to it), headers, redirects of all four hosts and HTTP, compression, differences from the local output, bot challenges served to crawlers, and a `site:` search for what is indexed.

## Verify

Confirm every finding on the served response (URL, headers, HTML) or a measurement, not on source reading alone. Support claims about search engine behavior with their current documentation and link it; label opinion and keyword guesses as such. Do not report outdated advice (e.g. meta keywords, keyword density). List what looks plausible but unconfirmed separately and say what would confirm it (e.g. a Search Console report the API does not give).

## Report

Write the report to `docs/seo-audit-<YYYY-MM-DD>.md` (add `-2`, `-3` if that name exists; never overwrite), then give the user its path and a short summary in the reply. The repository is public and the report contains Search Console data, so don't commit it, and tell the user so in the reply.

Start with a table of the pages: URL, status, indexable, canonical, `hreflang`, title and description (with lengths), `h1`, structured data.

Then a Search Console summary: date range, clicks, impressions, CTR and average position with the change between the two 28-day periods, top queries and pages, sitemap status, and the index state of each inspected URL.

Then rank findings by expected search impact (High, Medium, Low). For each one:

- **Title** and impact
- **Location**: URL and `file:line`
- **Evidence**: what was observed and how
- **Why it matters**: the effect on crawling, indexing, ranking or click-through
- **Fix**: the smallest change, in every language where text is involved

End with what was checked and found sound, what was not covered, and what only the user can do outside the repo (Search Console web interface and writes, DNS, Cloudflare, backlinks). If there are no findings, say so; do not pad the report.
