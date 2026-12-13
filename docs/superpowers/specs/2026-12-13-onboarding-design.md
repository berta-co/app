# Onboarding (design)

Written 2026-12-13. Status: awaiting approval. Replaces the dashboard Setup lock.

## Intent

New users drift between sign-in and their first sent message, and we cannot see where or optimise ads for it.
A gated, step-by-step onboarding (questionnaire, pair a device, send a test message) fixes both: users are
led to the point where Berta works for them, every step is measured (Meta CAPI and a funnel), and those who
stop are resumed and emailed.

## Goals

- A gate: until onboarding is done the dashboard is closed. A user with no paired device is sent back to
  the pairing step, at any time (first pairing, or after a WhatsApp logout).
- Mobile first, desktop works. On mobile, pairing opens on the manual code (pair with code); the QR code
  is one tap away. On desktop the QR code is first.
- Each step is reported to Meta (CAPI) and to PostHog, so campaigns can be optimised per step.
- Resume where the user left off; reminder emails for each stuck step.
- Public `/dummy-onboarding` on production: the same component as the real one, no data written, fake
  pairing, for review.

## Non-goals and anti-goals

- No gift credits for the questionnaire. It must not feel like a paywall to get through.
- No new tracker, cookie or third-party script (`docs/cookies.md` stays as is).
- Not a tour of the dashboard after onboarding.
- Anti-goal: a funnel that disagrees with the database. Steps are facts in the DB, never client-reported.

## Approaches considered

- **A. `onboarding_steps` table plus derived state (chosen).** Pairing is read from `devices`; steps that
  leave no other trace (questionnaire answered/skipped, test sent, completed) are rows `(user_id, step, at)`.
  The same rows are the funnel.
- B. A `users.onboarding_step` column: no timestamps per step, goes stale after a device logout, and needs a
  second log for the funnel anyway.
- C. Everything derived from existing data: skipping the questionnaire and the test message leave no trace.

## Design

### State and gate

- Table `onboarding_steps (user_id, step smallint, at timestamptz, PK (user_id, step))`, FK to `users` cascading.
  App-level enum `OnboardingStep` (append-only): `Questionnaire` (answered), `QuestionnaireSkipped`,
  `TestSent`, `TestSkipped`, `Done`. Pairing is not a row: it is `devices.paired`.
- Current step, computed by the server in one function (`src/onboarding.ts`), shown in this order:
  1. no paired device -> **pair** (wins over everything, also for users that were `Done` before),
  2. no `Questionnaire`/`QuestionnaireSkipped` -> **questionnaire**,
  3. no `TestSent`/`TestSkipped` -> **test**,
  4. else **done** (insert `Done` once, if missing).
  The order puts pairing first only when it is missing; a user who pairs through an assistant (MCP
  `pair_device`) opens the dashboard at the questionnaire.
- Existing users: a migration inserts `QuestionnaireSkipped`, `TestSkipped` and `Done` for every user with a device
  that was ever paired (`paired_at is not null`), so nobody who works today is gated, and the funnel can tell them apart. They still return to pairing if their device is logged out.
- The dashboard gate is in `src/dash.tsx` / the client `App`: `env` carries the current step; while it is not
  `done` the client renders `<Onboarding />` instead of the shell. Each step advances through a `/dash/onboarding/*`
  JSON route (Hono RPC), which writes the row and calls `notifyUser` after commit.
- Read-only phones: onboarding is a write flow but must work on phones, so `useReadOnly` does not hide it.

### Steps

1. **Sign-in** is the existing flow; its end redirects to the dashboard, which shows the next step.
2. **Questionnaire**: one survey per language (en, he, es, pt) on the existing `surveys` tables, id kept in
   `config.ts` per language, two required multiple-choice questions (what you want to send, who to; the third, how you found
   us, was dropped). Answers go through `submitSurvey` (one transaction, the
   locked survey row, no credits). The step renders the survey's questions with the existing field helpers
   in a card-per-question mobile layout, not the standalone survey page. There is no Skip button; `QuestionnaireSkipped` is recorded only when there is no survey to answer.
3. **Pair**: the existing pairing WebSocket and slots. New mobile-first UI: code by default when
   the user agent is a phone, otherwise QR; a toggle for the other. Pairing with a phone number code is a
   Baileys capability (`requestPairingCode`); the worker side is an addition to `worker/` and its pairing
   protocol and tests (builder: check the Baileys version in use first; if code pairing needs the number
   first, the step asks for it).
4. **Test**: the existing `/v1/test` (cooldown and failure rules unchanged) to the user's own number. Success
   records `TestSent`; failure offers retry; after a failure there is Skip, which records `TestSkipped`.

### Measurement

- Meta CAPI: `job/meta.ts` already reads steps from the data. Add `MetaStep` values (append-only)
  `QuestionnaireDone` (answered or skipped), `TestSent`, `OnboardingDone`, mapped to custom events
  `OnboardingQuestionnaire`, `OnboardingTest`, `OnboardingDone`. `DevicePaired` stays as it is. All the
  existing rules apply (non-EU, no GPC, `meta_users`, the 7-day limit). Update `docs/facebook-ads.md`.
- Funnel: PostHog server events from the same transitions (`onboarding_step` with `step` and `lang`,
  plus `onboarding_done`), through `src/posthog.ts`, honouring its existing privacy rules; a PostHog funnel
  insight is created through its MCP. `/admin` also shows counts per step from `onboarding_steps` and `devices`.
- The dummy page sends nothing anywhere.

### Resume and emails

- Resume is the computed current step; nothing else is stored.
- `job/reminders.ts`: replace the current `pair` reminder with onboarding reminders by stuck step. New
  `ReminderEmail` values (append-only): `OnboardingQuestionnaire`, `OnboardingTest`; the existing `PairDevice`
  email stays for the pair step. Rules as today: promotional, opt-out link, once per step, delay and window
  in `src/limits.ts` and `docs/limits.md`, in the user's `lang`, links to `/dash`.
  Delays are proposals: 1 day for each step.

### Dummy page

- `/dummy-onboarding` (and `/<lang>/dummy-onboarding`): public, `noindex`, `no-store`, not in the sitemap.
  It mounts the same `<Onboarding />` with an in-memory API adapter: no DB, no session, no worker,
  no events. Pairing is faked (a fixed sample QR/code, "connected" after a few seconds). Query `?step=` jumps to a step
  and `?desktop=1` / `?mobile=1` force the layout, for review.
- Real and dummy share the component through an `OnboardingApi` interface; the real adapter is Hono RPC.

### Cleaning the old Setup lock

Removed, because the gate replaces it:
- Client: `isSetUp` and `openTab`'s locked branch (`derived.ts`, tests), locked tab links and `setupNeeded` title
  (`App.tsx`), the "setup needed" note (`Setup.tsx`), `isSetUp` use in `FooterNotice` and `StatusBar`,
  and the `setupNeeded` / `setup-needed` strings and CSS in all four languages.
- Server: `isSetUp`, `assertSetUp`, `SetupRequiredError` (`api.ts`, `mcp.ts` message, `app.tsx` contacts
  import redirect), and their tests (`setup-required.test.ts` and users of it).
  After this, API and MCP writes before pairing are allowed again (the dashboard gate is the only gate).
  `DeviceNotPairedError` stays: sending still needs a paired device.
- `Setup.tsx` stays, as the Settings tab for timezone, devices and apps; `openTab` falls back to the first tab.
- `reminders.ts`: the comment and `since` rules that assume the Setup lock.
- Docs: `docs/agents/features.md` (Setup required), `docs/agents/dashboard.md` (Setup lock): rewritten for
  onboarding; `CLAUDE.md` gets one line about onboarding.

## Constraints from the project

- Bun, Hono RPC, `hono/jsx/dom`; Lucide icons only; no `dangerouslySetInnerHTML` (the QR already is the one case).
- i18n: every string in en, he, es, pt (logical CSS properties; the RTL layout checked in the dummy page).
- `db.sql` and `db.ts` in sync plus a migration; new enums append-only; limits in `src/limits.ts` and `docs/limits.md`.
- Walkthroughs rerun in every language after the UI change.
- Nothing is committed or pushed unless asked.

## Left to the builder

- The exact questions and copy (reviewed on the dummy page first).
- Code pairing details in the worker.
- Layout, animation, the progress indicator.
- Index and query shape for the admin funnel counts.

## My calls (not discussed, please check)

1. No gift credits for the questionnaire.
2. Test message is required, with Skip only after a failure.
3. Reminders: 1 day for each step.
4. Server-side write refusal before pairing goes away with the lock (API and MCP).
5. Existing paired users are backfilled as done.
6. Onboarding works on read-only phones.
