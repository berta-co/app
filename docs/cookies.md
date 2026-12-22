# Cookie consent: no banner

Checked 2026-11-28 against the code and the response headers of berta.co. An engineering
assessment, not legal advice.

**Conclusion: a banner is not needed, so there is none.** Everything stored in the browser is
either needed for something the visitor asked for, or remembers a preference. The EU rule
(ePrivacy Directive, article 5(3)) asks for consent for anything else.

## What is stored

| Name | Where | When | Lifetime | Why no consent |
| --- | --- | --- | --- | --- |
| `lang` | cookie | any page with a language in its address | 1 year | interface preference (see below) |
| `session` | cookie | after Google sign-in | up to 400 days | keeps the user logged in |
| `ref` | cookie | only after following a friend's referral link (`/r/<token>`); removed at sign-in | 30 days | remembers the link the visitor chose to follow, so signing up later credits the friend; holds the referrer's signed id, nothing about the visitor |
| `terms` | cookie | after accepting the terms | like the session | remembers the user's choice |
| `g_state`, `g_cstate` (the contacts import), `login_popup`, `login_next` | cookies | during sign-in and the contacts import | 10 minutes | security and the flow itself |
| `meta_test` | cookie | the admin only, after sending test events in `/admin` | 1 hour | the admin's own tool |
| `__cf_bm` | cookie, set by Cloudflare | any request | 30 minutes | bot protection |
| live updates token, Firebase data | local storage, IndexedDB, service worker | only after the user turns live updates on | until turned off | the feature the user asked for |
| Dodo Payments | the checkout frame on their domain | when the user buys | theirs | the payment the user asked for |

Analytics (`src/posthog.ts`) and Facebook ads (`src/meta.ts`) run on the server and store
nothing in the browser. PostHog also gets, from dashboard requests, how far a new account gets in the first-use
setup (`onboarding_step`, `onboarding_done`: the step name, the offered options picked there and the language, no account data; privacy policy
names it). Session recording of the dashboard (`session-recording.md`) is a script
in the browser that stores nothing (`persistence: "memory"`) and is not loaded for visitors from
the EEA, the UK and Switzerland.

The admin funnel (`src/funnel.ts`) also runs on the server and stores nothing in the browser. Our database gets one row per
visitor per day: a hash of a random salt (deleted after two days), the IP address and the browser type, where the visit came
from and whether sign in was clicked (kept `VISITS_KEPT_DAYS`); accounts keep that source, and links in our emails carry a
per-email `em` parameter, so we know which email was clicked and by which account.

Email open and click tracking (Resend, on for the whole sending domain berta.co since 2026-12-03, tracking
subdomain `links.berta.co`) stores nothing in the browser: an email carries a one-pixel image and its links go through
`links.berta.co`. It is disclosed in the privacy policy. Some readings of article 5(3) also cover such tracking in emails;
a banner cannot ask for it, since it happens in the mail client, so the exposure is the disclosure, the unsubscribe link on
promotional mail, and the option of turning it off in the Resend dashboard (Domains, berta.co).

## Weak points

- **`lang`** is set from the page's address, not only when the visitor picks a language, and
  lasts a year. Regulators accept preference cookies the user asked for, and are stricter about
  long-lived ones set automatically. The risk is small (two possible values, no identifier). The
  strict alternative: set it only from the language menu.
- **Server-side measurement still processes personal data** (IP address, browser type). That is
  a GDPR question (legal basis and the privacy policy), not a cookie one, and some regulators
  read article 5(3) widely enough to include it. PostHog stores neither. For Meta we avoid the
  question by sending nothing about visitors from the EEA, the UK and Switzerland.
- **The funnel reported to Meta** (`facebook-ads.md`) sends a hash of a new account's email (or the ad click) with its
  first steps (pairing, contact, template, schedule, and the onboarding questions, test message and end). Nothing is stored in the browser, so no banner, but it is personal data going to an advertiser: the privacy
  policy says so, and nothing is sent for the EEA, the UK, Switzerland or Global Privacy Control. Accounts made before
  2026-11-30 are not reported.
- Outside the EU: Israel's privacy law asks for a clear notice (the privacy policy); US state
  laws mostly ask for an opt-out, and we honour Global Privacy Control for Meta.

## When this changes

A banner or an opt-in is needed before adding: a Meta or other advertising pixel, `_fbc` /
`_fbp` cookies, Google Analytics, session recording of European visitors (an opt-in inside the
dashboard rather than a banner), or Meta events for them.

`src/cookies.test.ts` fails if a public page sets another cookie or loads a script from another
site.
