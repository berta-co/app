# Facebook and Instagram ads: the Conversions API

Server only (`src/meta.ts`): no Meta pixel, no script in the browser, no Meta cookie. Written
2026-11-28. Dataset `berta.co dataset` (id 990971250327941, business `berta.co`, ad account
4295562497243748).

## What is sent

| Event | When | Sent by | Optimise ads for it? |
| --- | --- | --- | --- |
| `PageView` | a public page is served to a visit that came from a Facebook or Instagram link | the request | no (landing page views, audiences) |
| `CompleteRegistration` | an account is created (waitlisted or not) | the sign-in request | **yes** |
| `DevicePaired` (custom) | the account first paired a device | `job/meta.ts` | once there are enough |
| `ContactCreated` (custom) | it first added a contact (typed, imported or by an assistant) | `job/meta.ts` | |
| `TemplateCreated` (custom) | it first made a template (not the welcome one) | `job/meta.ts` | |
| `ScheduleCreated` (custom) | it first created a schedule, to a contact or a group | `job/meta.ts` | the best sign of a real user |
| `OnboardingQuestion1`, `OnboardingQuestion2`, `OnboardingQuestion3` (custom) | it answered that onboarding question (by position), or the questionnaire was skipped | `job/meta.ts` | |
| `OnboardingQuestionnaire` (custom) | it answered the third (last) onboarding question (the same moment as `OnboardingQuestion3`), or the questionnaire was skipped | `job/meta.ts` | not used for optimising: the active ad sets (`in-en-2026-12`, `latam-es-2026-12`) optimise for `COMPLETE_REGISTRATION` (signups) |
| `OnboardingGreetingOccasion`, `OnboardingGreetingTemplate`, `OnboardingGreetingContact`, `OnboardingGreetingScheduled`, `OnboardingGreetingGroup`, `OnboardingGreetingGoogle`, `OnboardingGreetingGroups` (custom) | it first picked an occasion, picked a template, had a group or contact for it, scheduled the greeting, scheduled it to a group, opened the Google import, loaded its group list (the onboarding's greeting step) | `job/meta.ts` | `OnboardingGreetingGroup` or `OnboardingGreetingScheduled`, once there are enough |
| `OnboardingTest` (custom) | it sent the onboarding test message, or skipped it after a failure | `job/meta.ts` | |
| `OnboardingDone` (custom) | it finished the onboarding | `job/meta.ts` | |

Who an event is about:

| | `PageView` | Signup | Later steps |
| --- | --- | --- | --- |
| `fbc` (the ad click) | yes | if there is one | if there was one at signup |
| `em` (SHA-256 of the email) | never | only without `fbc` | only without `fbc` |
| `external_id` (SHA-256 of the user id) | never | yes | yes |
| `client_user_agent` | yes | yes | the one at signup |
| `client_ip_address` | yes | yes | no (not kept) |

Never a name, phone, contact, message or anything else the account holds.

Nothing is sent when:

- the visitor is in the EU, the EEA, the UK or Switzerland, or Cloudflare gives no country (`CF-IPCountry`);
- the browser sends Global Privacy Control (`Sec-GPC: 1`);
- it is a bot or a prefetch;
- (`PageView`) the visit has no click id.

## The funnel

At signup, an account that may be reported gets a `meta_users` row (the click, the browser type). Accounts made before
2026-11-30 have none and are never reported: they signed up under a policy that promised otherwise. The row, and with it
every later report, is deleted when the account opens the dashboard from Europe or with Global Privacy Control, when the
account is deleted, or by hand on request (`delete from meta_users where user_id = …`).

`job/meta.ts` (every 15 minutes) reads each step from the data itself (`devices.paired_at`, `contacts.created_at`,
`templates.created_at`, the schedules'), so the dashboard, the API, MCP, the import and the worker's pairing all count,
and nothing in those paths knows about Meta. Only the **first** of each is a step of the funnel: a 500-contact import is
one `ContactCreated`. `meta_events` records what was claimed and sent; the `event_id` is stable, so Meta drops a repeat.
Meta refuses events older than 7 days, so older steps are skipped. A thing made and deleted between two runs is missed.

For ads, make a custom conversion of a custom event in Events Manager to optimise for it.

## How the click survives until the signup, without a cookie

1. The link from Meta lands on `berta.co/...?fbclid=X`.
2. On such a page every link to our own site gets `fbclid=X` too, so it is still in the URL
   while the visitor reads other pages (the page is then `Cache-Control: private`).
3. `/login` reads it from its own URL, or from the address of our page that opened it (the
   popup sign-in; our `Referrer-Policy` sends the full address to ourselves only).
4. It goes to Google inside the OAuth `state`, next to the random value that the `g_state`
   cookie holds, and comes back to the callback, where the signup is reported.

So Google receives the click id (an opaque string) during sign-in. The privacy policy says so.

## `fbc` and `fbp`: should we capture them?

**`fbc` (the click id): yes, from the URL, not from a cookie.** It is the strongest match
there is: it names the exact click, so Meta can credit the right ad without knowing who the
person is. Meta's documented format is `fb.1.<time first seen, ms>.<fbclid>`, and it may be
built on the server with no pixel.

| | `fbc` from the URL (what we do) | `fbc` in a 90-day `_fbc` cookie (Meta's suggestion) |
| --- | --- | --- |
| Signup in the same visit | counted | counted |
| Visitor closes the tab and signs up days later by typing the address | **lost** | counted |
| Opens the page in another browser (see below) | only with the copied address | **lost** |
| Consent banner | not for storage: nothing is stored | needed in the EEA/UK: an advertising cookie |

**`fbp` (a browser id): no.** The pixel creates it (`_fbp`). Without the pixel we would have
to invent it and keep it in a cookie, which is exactly a tracking cookie: banner, privacy
policy, and little gain, because Meta can only link it to a person if its own scripts have
seen the same value, and they never do here.

**What this setup gives up**, compared with a pixel plus cookies:

- signups after the visitor left and came back without the link;
- view-through conversions (saw an ad, never clicked, signed up);
- anything from Europe;
- weaker matching for page views, which carry only the click. Signups and later steps without a click carry a hash of the
  email (decided 2026-11-30, with a new privacy text, no opt-in); with a click, the click alone.

Judge the campaigns by signups here too (`/admin`, PostHog with `utm_*`).

## Consent: no banner

See `cookies.md`. In short: we store nothing on the device for this, and we send nothing about
European visitors or accounts. This is an engineering choice, not legal advice. To report European
visitors, first add an opt-in, then change `CONSENT_COUNTRIES` in `src/visitor.ts` (session recording uses the same list).

## Turn it on

Steps 1 to 3 were done on 2026-11-28; check with 4 and 5 after the deploy.

1. In [Events Manager](https://business.facebook.com/events_manager2), with the ad account that
   will pay for Berta's ads, create a **dataset** named `berta.co` and accept the Business
   Tools terms. (Do not reuse the `sipoor.im` dataset: another product.)
2. Put its id in `config.meta.datasetId` (`config.ts`).
3. Dataset → Settings → Conversions API → **Generate access token**. Put it in `.env` as
   `META_CAPI_TOKEN`, run `bun scripts/secrets.ts save`, and add it as a secret env var on
   `web` in DigitalOcean (then copy its encrypted value into `app.yml`).
4. Check, in `/admin` → Facebook ads: type the code from the "Test events" tab and press
   **Send test events** (one event of each kind appears there; the page shows Meta's answer). That browser's
   own events are then tests for an hour: from a country outside Europe, open
   `https://berta.co/en?fbclid=test123` and sign up with a new account to check the real flow.
   Meta still uses test events for measurement.
5. Check that `/admin` shows your own IP address and country. If it does not, the country
   gate and the match are wrong.
6. The funnel (added 2026-11-30), in this order: run
   `bun migrations/apply.ts migrations/2026-12-13-meta-funnel.sql` **before** the code is deployed (without it new
   accounts get no welcome template and are not reported), push to `main`, then apply `app.yml`
   (`monitoring.md`, "Applying app.yml"): it adds the `meta` job and its `META_CAPI_TOKEN`. Check the job's first log
   (`doctl apps logs <app-id> meta`) and Events Manager; if the copied token does not decrypt there, set it again on the
   job in the console.

## Naming

Lowercase, hyphens inside a name, so the same string works as `utm_campaign`.

- **Campaign**: `<region>-<lang>-<YYYY>-<MM>`: `region` is an ISO country code (`br`, `in`, `my`) or an area (`latam`), `lang` is the ad language (`en`, `es`, `pt`, `he`), the date is the launch month. Examples: `in-en-2026-12`, `latam-es-2026-12`. The name says who sees it and in what language, never the goal or the step (`in` always means India, not "onboarding").
- A campaign for one season ends with its name, so several can run at once in a region and language: `americas-en-2026-12-christmas`, `americas-en-2026-12-newyear`.
- **Ad set**: `<region> - <devices> - <optimizes for>`, spaces around the dashes, the last part only when the event isn't the campaign's default. Example: `latam - all devices - onboarding`.
- **Ad**: `<theme>-<lang>-<format>`: `birthday-es-image`, `general-en-video`.
- `utm_campaign` is the campaign name, character for character. Renaming a live campaign doesn't change the links of existing ads.

## Preparing the ads

- **Destination**: `https://berta.co/he` or `/en` (the page in the ad's language), with
  `utm_source=facebook&utm_medium=paid&utm_campaign=<name>` for our own numbers. Meta adds
  `fbclid` itself.
- **Objective**: website conversions on `CompleteRegistration`. With few signups a week the
  campaign will not leave Meta's learning phase; start with landing page views if so.
- **Audience**: outside the EEA, the UK and Switzerland, or accept that signups from there
  are not reported (they still show in `/admin`).
- **In-app browsers**: most ad clicks open inside Facebook or Instagram, where Google refuses
  to sign in. `/login` there shows "open berta.co in your browser" with the address to copy
  (it includes the click id). Expect to lose people at this step; compare `signin_click` with
  `signup` in PostHog. Phones pair with a code and can schedule; buying, settings and groups
  still need a computer.
- **Domain verification** (Business settings → Brand safety → Domains): use the DNS TXT
  record, added in Cloudflare; no code.
- Meta's rules on third parties apply to the ad text: Berta is not affiliated with WhatsApp or
  Meta, so avoid their logos and any wording that suggests it is.

## Not done: purchases

A `Purchase` event is not sent. `meta_users` now keeps what it would take (a step in `job/meta.ts` from `payments`, with
the amount); the privacy policy would have to name it first.

## Sources

Meta's [Conversions API](https://developers.facebook.com/docs/marketing-api/conversions-api/using-the-api),
[customer information parameters](https://developers.facebook.com/docs/marketing-api/conversions-api/parameters/customer-information-parameters),
[`fbp` and `fbc`](https://developers.facebook.com/docs/marketing-api/conversions-api/parameters/fbp-and-fbc).
