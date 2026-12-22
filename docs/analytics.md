# Analytics: which tool

**Since 2026-12-13** `/admin` shows one funnel from our own database (`src/funnel.ts`, `agents/features.md`); PostHog stays as below.

**Status:** PostHog Cloud EU (free), sent from the server only, was chosen instead of the
recommendation below. See `superpowers/specs/2026-11-28-server-analytics-design.md`.
The project (EU, id 372178, cookieless tracking on) and its dashboard "Berta: visits to signups"
are at <https://eu.posthog.com/project/372178/dashboard/1159200>; Claude manages them through
PostHog's MCP server (`https://mcp.posthog.com/mcp`).

Written 2026-11-28. A recommendation; nothing is installed yet. Prices and features come from
the vendors' pages on that date unless marked otherwise.

## Recommendation

**Umami Cloud, Pro plan ($20/month), EU region**, on the public pages only, next to what we
already have: Google Search Console (searches) and our database (everything after signup,
shown in `/admin`).

- No cookies, and by its own statement no personal data and no cross-site tracking, so no
  consent banner is expected.
- UTM reports, goals, funnels and attribution, with nothing to host.
- An API and MCP access, so Claude can read the numbers and report on them. This is what the
  Pro price buys: the free plan has the reports but neither of the two.
- 1M events a month, 2 years of retention, up to 20 websites.

## The gap to fill

| Step | Known today | Where |
| --- | --- | --- |
| Search impressions and clicks | yes | Search Console |
| Visits, sources, campaigns, landing pages | **no** | |
| Click on sign in, signup, and which source led to it | **no** | |
| Paired device, schedules, sends, failures, purchases | yes | database, `/admin` |

So the tool only has to cover the visit up to the signup. It does not need to see the
dashboard, contacts or messages.

## Options

| Tool | Cost | Claude can read it | Campaigns and signup events | Verdict |
| --- | --- | --- | --- | --- |
| **Umami Cloud Pro** | $20/mo | API and MCP | yes | recommended |
| Umami Cloud Hobby | free (100K events, 1 site, 6 months) | no | yes | fine if reading the dashboard by hand is enough |
| Umami, self-hosted | free software, plus a server | its own API | yes (confirm for the self-hosted version) | cheaper than Pro only with a small server, and we maintain it |
| PostHog Cloud EU | free up to 1M events, 1 year | free MCP | yes | the free alternative; see below |
| Plausible | $9/mo; API only on Business, $19/mo | API on Business | yes; funnels on Business | same idea as Umami, with less in the entry plan |
| Cloudflare Web Analytics | free | GraphQL API | **no** custom events, **no** UTM | cannot answer what brings signups |
| Google Analytics 4 | free | API | yes | cookies, a consent banner and Google's data use |
| Microsoft Clarity | free | | session replay and heatmaps | needs consent in the EEA, UK and Switzerland, and records the screen |

**PostHog instead**, if $0 matters more than simplicity: use its cookieless mode
(`cookieless_mode: "always"`, also enabled in the project settings), which identifies a visitor
by a daily server-side hash. It is a much larger product (replay, flags, surveys) to configure
and to keep switched off, and according to its docs the cookieless mode leaves out IP-based
enrichment such as location and bot detection.

## What we would measure

Events: pageviews (automatic), `signin_click`, `signup`, and the onboarding: `onboarding_step` (property `step`: `pair`,
`questionnaire`, `questionnaire_skipped`, `test`, `test_skipped`, plus `lang`; the greeting step sends one per interaction, each time: `greeting_occasion` (`occasion`, `suggested`), `greeting_template` (`design`), `greeting_google`, `greeting_groups`, `greeting_contact` (`method`: `manual`, `existing` or `group`) and `greeting_scheduled` (`occasion`, `design`, `recipient`: `group` or `person`)) and `onboarding_done` (`lang`). Each is sent
once, by the request that first recorded the step (`pair` and `onboarding_done` are noticed at the user's next dashboard load or onboarding request after it happened, not at the moment of pairing) (`src/dash-data.ts`), with nothing about the account. Cookieless PostHog
identifies a visitor by a daily hash, so a funnel insight over these events only works within one day; the exact funnel
is in the database (`onboarding_steps`) and in /admin. Everything else later stays in the database.

Questions to answer every week:

1. Which sources and campaigns bring signups, not only visits?
2. Which pages and blog posts do new users land on, and which of them lead to a signup?
3. English against Hebrew: visits and signup rate.
4. Search: queries with impressions and few clicks (Search Console).
5. Of last week's signups, how many paired a device, sent a message and bought (database)?

Links we post (LinkedIn, YouTube, comments) need `utm_source`, `utm_medium` and `utm_campaign`.

## Integration, when approved

- Load the script only on pages meant for search results (`description` in `Layout`). Never on
  `/stop/<token>` (the URL identifies a recipient), `/admin`, OAuth pages or the dashboard.
- The CSP in `src/app.tsx` allows scripts from our origin only: add the Umami origins there.
- `signup` is only known on the server (`grantFreeCredits` returns true). Umami accepts
  server-side events; check during setup that such an event joins the visitor's session, and
  what it needs for that (IP address, User-Agent).
- Privacy policy (`src/pages.tsx`): add Umami to "Who else handles it", describe what it gets,
  and replace "No analytics or advertising cookies" with a sentence that says the analytics use
  no cookies.
- A `/analytics` command, like `/market-intel`, that reads Umami, Search Console and the
  database totals and writes a report in `private/reports/`.

## What you need to do

Create the Umami Cloud account in the EU region, add `berta.co`, and give the website id and an
API key (into `.env`, then `bun scripts/secrets.ts save`).

## Sources

- [Umami pricing](https://umami.is/pricing), [API keys](https://docs.umami.is/docs/cloud/api-key),
  [sending events](https://docs.umami.is/docs/api/sending-stats)
- [Plausible pricing](https://plausible.io/#pricing), [Stats API](https://plausible.io/docs/stats-api)
- [Cloudflare Web Analytics FAQ](https://developers.cloudflare.com/web-analytics/faq/)
- [PostHog pricing](https://posthog.com/pricing), [MCP](https://posthog.com/docs/model-context-protocol),
  [cookieless tracking](https://posthog.com/tutorials/cookieless-tracking) (pricing and cookieless
  details read from search results of posthog.com, not from the full pages)
- [Clarity consent](https://learn.microsoft.com/en-us/clarity/setup-and-installation/consent-management)
  (read from search results)
