---
description: Translate the whole site into a new language (pages, dashboard, emails, blog posts, social posts, Facebook ads)
argument-hint: "<language code or name, e.g. es or Spanish>"
---

Add this language to Berta and translate everything into it: $ARGUMENTS

When you are done, a visitor who speaks it can use the whole site in it, gets emails in it, and the marketing material exists in it, ready for the user to publish.

## The argument

- Resolve it to one language with a two-letter ISO 639-1 code (`<lang>` below): paths are matched as `/[a-z]{2}` (`splitLangPath`) and `pickLang` ignores the region. If it is empty, ambiguous, names several languages or has no two-letter code, ask.
- A regional variant (e.g. Brazilian Portuguese) keeps the two-letter code and sets `locale`. If the variant or the form of address matters (tú / usted, du / Sie, gendered verbs) and the request does not say, pick what consumer apps in the biggest market use and state it in the report.
- If the language is already supported, do not add it again: compare every item below against English, translate what is missing or stale, and report what changed.

## Rules

- **Nothing leaves the repo.** Never post, schedule or upload social posts or videos. Never create, edit, duplicate, activate, pause or delete anything in Meta (campaigns, ad sets, ads, creatives, audiences, media), even if a campaign already exists or is running: no `facebook-ads` MCP tool that writes, no Ads Manager. Ads end as files in the repo.
- Never connect to the live database, bucket, Dodo, Firebase, Resend or Discord, never apply a migration, and never start the worker (`worker/wa.ts`). Anything that serves or tests the app uses a throwaway PostgreSQL (see "Local setup" in `.claude/commands/seo-audit.md`, including the emptied credentials).
- Do not commit, push or deploy unless asked. Do not discard uncommitted work.
- Read `CLAUDE.md` first. Its rules apply (no new `raw()` or `dangerouslySetInnerHTML`, limits from `src/limits.ts`, Lucide icons).
- The lists below are a starting point. File names go stale: **find every place that depends on the language** (search for `Lang`, `"he"`, `'he'`, `he:`, `Hebrew`, `LANGS`, and Hebrew letters `[א-ת]`; Hebrew is the working example of a second language) and handle anything new.

## How to translate

- Translate from English (`en.ts` and the English texts); look at the Hebrew only to see how a second language handled something. Write what a native marketer or UI writer would write, not a word-for-word rendering. Headlines, ads and posts are adapted, not translated literally.
- Same facts: prices, limits, credit counts, claims and disclaimers ("not affiliated with WhatsApp / Meta") stay as in English. Keep values that come from code (`src/limits.ts` constants, placeholders) as code, never as typed numbers.
- Keep unchanged: `berta.co`, product names, URLs, commands, MCP tool names, `{{name}}`-style placeholders, `{prefix}` / `{box:…}` / `{walkthrough:…}` / `{slideshow}` slots, HTML tags, ids and anchors.
- Names of other apps' menus and buttons (WhatsApp "Linked devices", ChatGPT "Add custom MCP server") are what that app really shows in `<lang>`. Check the vendor's help pages; if the app has no `<lang>` interface or you cannot confirm the wording, keep the English name.
- Before translating, write a short glossary (device, contact, template, schedule, credit, pairing, linked devices, …) and the form of address, and use them everywhere.
- Plurals and numbers: cover every plural form the language has (`Intl.PluralRules`), not just one / many. Check dates, ordinals, weekday and month names as `describe` composes them, including grammatical case and agreement. Examples (names, phone numbers, holidays) fit the market.

## What to translate and wire up

1. **Language plumbing**: `Lang` and any new interface need (`src/i18n/index.ts`), new `src/i18n/<lang>.ts` implementing all of `Translation` (strings, formatting functions, `describe`, welcome template, `sampleName`, `dir`, `locale`, own `name`), `src/i18n/langs.ts`, and every hardcoded `"en" | "he"` (e.g. `src/client/stores.ts`).
2. **Database**: the `lang` CHECK constraints on `users` and `templates` in `db.sql`, matching types in `db.ts`, and a new `migrations/<date>-lang-<lang>.sql` that replaces both constraints.
3. **Pages and dashboard**: everything comes from `src/i18n`, but check for strings written elsewhere (pages, `public/*.js`, server JSX). Update sentences in **every** language that list the languages (e.g. the guide's "switches between English and Hebrew").
4. **Emails**: all of `emails` (account, credit, device, pause, activation, welcome and reminder emails, opt-out text).
5. **Messages sent to recipients and users' phones**: the removal link's line, the welcome template, the device test message.
   - **Sample name** (`sampleName`): the first and last name that fill a template's name placeholders when the user sends it to their own phone as a test, picked by the template's language. Use a common first name (gender-neutral if there is a natural one) and a common last name from the language's biggest market, in its own script and spelling (not a transliteration of the English one), both within `CONTACT_NAME_MAX`. Name it in the report.
6. **Blog** (`docs/blog-migration.md`): for every post on the site (list the slugs from `https://berta.co/sitemap.xml`; their folders are in `blog/`), write `blog/<slug>/<lang>.json` (title, description of at most 160 characters, all blocks; internal links point to `/<lang>/…`), delete `blog/<slug>/walkthroughs/` if there is one, so the new recordings are used (after step 9), and `check` it. Publishing (after committing, which it requires) is the owner's step and comes **before** the release: the running app ignores the new language, while the new app skips a post that lacks it. Tell the owner so in the report.
7. **Social posts**: write `private/social/<lang>.md` with ready-to-paste posts: one launch post and one per blog post and per walkthrough video, for LinkedIn, Facebook and YouTube (title and description), each link with `utm_source`, `utm_medium` and `utm_campaign` (`docs/analytics.md`). Translate existing post texts found in the repo too. Translate the banners (`assets/banner*.html` → `assets/banner*-<lang>.html` and its PNG at the same size).
8. **Facebook ads**: add `<lang>` to `private/ads/facebook-test/copy.ts` (every concept: picture and video text, primary text, headline, description, URL), add the font the script needs to `style.css`, and draw the files with `bun private/ads/facebook-test/render.tsx`. Look at every picture and a frame of every video for overflow and clipping. Verify per market any claim that depends on country or language (which assistants work there). Leave the README's record of the published campaign as it is.
9. **Walkthroughs** (`walkthrough/README.md`): write `walkthrough/i18n/<lang>.yml` (every script's title and captions, and the typed sample text; menu and button names exactly as in `src/i18n/<lang>.ts`), run **every** script with `bun walkthrough/run.ts walkthrough/scripts/<id>.yml --lang <lang>`, add the imports to `src/walkthroughs.ts`, and look at every slide with its marks drawn (play the guide, or record it with `walkthrough/video.tsx`): marks on the right element, typed text inside its field, date and time fields in the language. For the ChatGPT tutorial translate the captions only: its screenshots stay English.
10. **Layout**: if the language is right-to-left, or its text is longer or in another script, check fonts, wrapping, buttons, the status bar, menus, the phone layout and emails. CSS uses logical properties.
11. **Tests and docs**: extend the tests that enumerate languages (`i18n.test.ts` shape, directions and `describe` cases; sitemap, blog, guide, routes, emails), and update `CLAUDE.md` and other docs that say there are two languages.

**Stays English**, as it does for Hebrew (`CLAUDE.md`, i18n): privacy policy and terms (shown with the translated note), OAuth consent pages, the ChatGPT tutorial's screenshots, API and MCP texts, the admin panel. Do not widen this list; if something else cannot be translated, say why in the report.

## Verify

- `bun test`, `bun run typecheck` and `bun run build:client` pass.
- Run the app locally and crawl every public page under `/<lang>/`; screenshot them and every dashboard tab, desktop and phone, and read the screenshots. Render every email and the removal, unsubscribe, waitlist, terms, login and feedback pages.
- Search the `<lang>` output for leftover English that is not in the list above.
- Proofread all new text once more as a native reader would: meaning against the English, grammar, glossary, consistent form of address.

## Report

- What was added, by area, and the glossary and form of address chosen.
- Where to review: the screenshots, `private/social/<lang>.md`, `private/ads/facebook-test/out/index.html`.
- What was left in English, wording you are unsure of, and claims you could not verify. Recommend a native speaker's review; say that none happened.
- What the user must do, in order: review, apply the migration (`bun migrations/apply.ts <file>`) **before** deploying (the new code writes `<lang>`), deploy, then post and create ads by hand if wanted.
