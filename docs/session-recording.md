# Session recording of the dashboard

Built 2026-11-28, with PostHog Session Replay (project 372178, EU). It records `/<lang>/dash`
only, to see where new users get stuck.

## Who is recorded

Decided on 2026-11-28: **everyone outside the EU, the EEA, the UK and Switzerland, without an
opt-in.** `src/recording.ts` decides on the server (the same rule as Meta, `mayMeasure` in
`src/visitor.ts`): nothing for an unknown country (`CF-IPCountry`), a browser with Global Privacy
Control, or a bot, and only in production. Anyone else gets no recorder at all. To record
European users, add an opt-in first. This is an engineering choice, not legal advice.

## What is recorded

Layout, clicks and scrolling. The settings are in `src/client/record-options.ts`:

- all text and inputs are masked;
- every attribute is masked unless it only describes the layout (a new one is hidden until it is
  added to the list);
- images, frames, canvases, videos and the pairing QR code (`.qr`) become empty boxes. Anything
  else that could pair or sign in to an account must be added there;
- no network or console capture, no autocapture, no events other than the recording
  (`before_send`), no `identify`: a recording is not linked to an account;
- `persistence: "memory"`: no cookie and no local or session storage, so each page load is a new
  recording id.

Checked on 2026-11-28 in Chrome with made-up names, numbers and messages, reading everything the
recorder tried to send, on a desktop and a phone-sized window: none of them appeared, and the
browser's cookies and storage did not change. Repeat such a check after upgrading `posthog-js`
or changing these settings.

A recording therefore shows which tab was open and what was clicked, with asterisks for words.

## How it is loaded

`posthog-js` is bundled into its own file, `public/build/record.js` (about 0.7 MB), which the
dashboard imports only when told to. Nothing loads a script from PostHog; the CSP only lets the
page connect to `eu.i.posthog.com` and `eu-assets.i.posthog.com` (the recorder's settings).

Session replay must also be on in the PostHog project settings. The free plan covers 5,000
recordings a month and keeps each for up to 30 days; the privacy policy states that limit.

## Alternatives considered

| Tool | Cost | Claude can manage it | Privacy | Verdict |
| --- | --- | --- | --- | --- |
| **PostHog** | free to 5,000 a month | MCP | EU, browser-side masking; no cookie with memory persistence (to verify) | recommended |
| Microsoft Clarity | free | MCP and an export API (10 requests a day, last 1–3 days, numbers only, no recordings) | needs consent in the EEA, UK and Switzerland; without it recordings are limited; Microsoft is one more processor | free and simple, weaker on both of our requirements |
| OpenReplay | self-hosted free; cloud from $199/mo | API; MCP claimed by reviews, not confirmed | best control when self-hosted | we would run and maintain a server |
| Sentry Replay | 50 replays a month free | MCP | masks by default | too few replays; built for errors |

## Sources

Read on 2026-11-28:
[PostHog privacy controls](https://posthog.com/docs/session-replay/privacy),
[data collection and cookieless modes](https://posthog.com/docs/privacy/data-collection),
[pricing](https://posthog.com/pricing),
[recording retention](https://posthog.com/docs/session-replay/recording-retention),
[Clarity consent](https://learn.microsoft.com/en-us/clarity/setup-and-installation/consent-management),
[Clarity export API](https://learn.microsoft.com/en-us/clarity/setup-and-installation/clarity-data-export-api),
[OpenReplay pricing](https://openreplay.com/pricing). Sentry's numbers come from third-party
pages in search results.
