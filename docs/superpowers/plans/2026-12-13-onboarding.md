# Onboarding Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A gated, resumable, measured onboarding (questionnaire, pair, test message) that replaces the dashboard Setup lock, plus a public `/dummy-onboarding` review page.

**Architecture:** A small `onboarding_steps` table stores the steps that leave no other trace; the current step is computed on the server from it and from `devices.paired`. The dashboard client renders one `<Onboarding api state />` component, fed either by the real Hono RPC adapter or by an in-memory dummy adapter (the public page). Meta CAPI steps come from `job/meta.ts` reading the table; PostHog events are sent from the onboarding routes; reminder emails come from `job/reminders.ts`.

**Tech Stack:** Bun, Hono (+ RPC, `hono/jsx/dom`), Kysely/PostgreSQL, Baileys worker (code pairing already exists: `worker/code-pairing.ts`), PostHog, Meta CAPI, Resend.

**Spec:** `docs/superpowers/specs/2026-12-13-onboarding-design.md`

## Global Constraints

- Bun only (`bun test`, `bun run typecheck`, `bun run build:client`). Tests run against a throwaway PostgreSQL via `src/test-setup.ts`; schema comes from `db.sql`.
- `db.sql` is the schema source of truth; keep `db.ts` in sync; migrations in `migrations/YYYY-MM-DD-name.sql` applied with `bun migrations/apply.ts <file>`.
- App-level smallint enums (`OnboardingStep`, `MetaStep`, `ReminderEmail`) are append-only: never renumber.
- Every constant in `src/limits.ts` and `docs/limits.md`; no literals elsewhere.
- Every user string in `en`, `he`, `es`, `pt` (`src/i18n/index.ts` `Translation` type, then the four files). CSS uses logical properties. Lucide icons only. No `dangerouslySetInnerHTML` or new `raw()` (the pairing QR is the only existing one).
- A dashboard write calls `notifyUser` after commit; components don't reload after saving. Phones are read-only for new write controls via `useReadOnly`, but onboarding must work on phones (not hidden).
- Promotional emails respect `email_opt_out_at` and carry the unsubscribe link.
- No new cookie, storage, third-party script or tracker.
- No commits or pushes unless the user asks in that conversation: commit steps below are written for when they do; otherwise skip them and leave the tree dirty.
- Only `src/rrule.ts` imports `rrule` (untouched).

## Review Focus

1. A user who was `Done` and whose device is later logged out gets the pair step again, and after re-pairing goes straight to the dashboard (no questionnaire or test again). Pinned in Task 1.
2. The same step posted twice, or from two tabs at once, writes one row and does not error. Pinned in Task 2.
3. No open survey for the user's language, or the user already answered it: the questionnaire is skipped (recorded as `QuestionnaireSkipped`), never a dead end. Pinned in Task 3.
4. Test message: `too_soon` (cooldown) and `send_failed` answers must keep the user on the step with a retry, and Skip must appear only after a failure. Pinned in Tasks 2 and 5.
5. The dummy page writes nothing: no `fetch` to `/dash`, `/api` or the worker, no PostHog or Meta event, and a phone-sized viewport defaults to code pairing. Pinned in Tasks 5 and 6.
6. A user who pairs through an assistant (MCP `pair_device`) while on the pair step moves on without reloading (`notifyUser` of `onboarding`). Pinned in Task 2.

---

### Task 1: Schema, step enum and the step computation

**Files:**
- Modify: `db.sql`, `db.ts`
- Create: `migrations/2026-12-13-onboarding.sql`, `src/onboarding.ts`, `src/onboarding.test.ts`

**Interfaces:**
- Produces (`src/onboarding.ts`):
  - `export const OnboardingStep = { Questionnaire: 1, QuestionnaireSkipped: 2, TestSent: 3, TestSkipped: 4, Done: 5, Paired: 6 } as const` (`Paired` is a marker for the funnel only: the gate still reads `devices.paired`)
  - `export type OnboardingStepName = "pair" | "questionnaire" | "test" | "done"`
  - `export async function currentStep(userId: number): Promise<OnboardingStepName>` (inserts `Paired` when a paired device is first seen and `Done` once when everything is complete)
  - `export async function recordStep(userId: number, step: number): Promise<boolean>` (idempotent; true when a row was inserted)
- Table `onboarding_steps (user_id int, step smallint, at timestamptz default now(), PK (user_id, step))`, FK `users` ON DELETE CASCADE.

- [ ] **Step 1: Write failing tests in `src/onboarding.test.ts`** using `makeUser` and a helper that inserts a paired device (`devices.paired = true`, `paired_at = now()`, `phone_number`): 
  - `currentStep: a new user is at pair` ; `currentStep: paired user without rows is at questionnaire`; `Questionnaire` or `QuestionnaireSkipped` row moves to `test`; `TestSent` or `TestSkipped` moves to `done` and inserts the `Done` row (exactly one, second call inserts none).
  - `currentStep: records Paired once when a paired device is first seen, and never twice`; `currentStep: a Done user whose device is logged out is at pair, and back at done after re-pairing, with no new rows`.
  - `recordStep: second call returns false and leaves one row`.
- [ ] **Step 2: Run** `bun test src/onboarding.test.ts` — expect FAIL (module missing).
- [ ] **Step 3: Add the table** to `db.sql` (with a comment naming the enum and that pairing is not a row) and `db.ts`; write the migration, which also backfills every user having a device with `paired_at is not null` with `Paired`, `QuestionnaireSkipped`, `TestSkipped` and `Done` rows (`on conflict do nothing`).
- [ ] **Step 4: Implement `src/onboarding.ts`**: pair wins when no device has `paired`; then questionnaire, test, done as in the spec; `recordStep` is `insert … on conflict do nothing`.
- [ ] **Step 5: Run** `bun test src/onboarding.test.ts` and `bun run typecheck` — expect PASS.
- [ ] **Step 6: Commit** `git add db.sql db.ts migrations src/onboarding*.ts && git commit -m "feat: onboarding steps table and current step"`.

### Task 2: Dashboard routes and the `onboarding` store

**Files:**
- Modify: `src/dash-data.ts` (routes), `src/push.ts` and `src/client/stores.ts` (a new store name `onboarding`), `src/dash.tsx` (boot), `src/limits.ts` + `docs/limits.md` (nothing new yet unless a constant is needed), `src/client/stores.test.ts` as needed
- Test: `src/onboarding-routes.test.ts`

**Interfaces:**
- Consumes: `currentStep`, `recordStep`, `OnboardingStep` (Task 1); `testSend` and the device lookup used by `POST /devices/:id/test` in `src/dash-data.ts`; existing add-device function through `withRoom` (`addDevice` in `src/api.ts`).
- Produces, all under `/dash/onboarding` (Hono RPC, typed via `DashApi`):
  - `GET /` → `{ step: OnboardingStepName; device_id: number | null; phone: string | null }`
  - `POST /device` → ensures the user has one device (creates an unpaired one named by the request language's `dash.onboarding.deviceName` if none) → `{ device_id: number }`
  - `POST /questionnaire/skip`, `POST /test/skip` → `{ step }`; test skip answers 409 `not_failed` unless a test failure was recorded for this user in the last `ONBOARDING_SKIP_AFTER_FAILURE_MS` (add to `src/limits.ts`, `docs/limits.md`; the failure is kept in a module-level `Map<number, number>` set by `/test`).
  - `POST /test` → sends the test message to the user's paired device (reuse the logic of `/devices/:id/test`, extracted to one shared function `sendDeviceTest(userId, deviceId, lang)`); success records `TestSent`; errors are the existing codes (`too_soon`, `device_not_paired`, `send_failed`).
  - Every successful write ends with `void notifyUser(user_id, "onboarding")`; the store `onboarding` is seeded in `Boot` and refetches `GET /dash/onboarding`.
  - Pairing completion (worker `paired`, MCP `pair_device`) must also notify `onboarding`: add it to the existing `notifyUser(…, "devices")` call where a pairing is recorded (find with `grep -rn "paired_at" src worker`).

- [ ] **Step 1: Failing tests** (`src/onboarding-routes.test.ts`, pattern of `src/api-routes.test.ts`): GET returns `pair` for a new user and `questionnaire` after a device is paired; `POST /device` twice returns the same `device_id`; `questionnaire/skip` twice returns 200 both times with one row; `/test` with an injected failing `testSend` returns the error and `test/skip` then succeeds, while `test/skip` before any failure is 409 `not_failed`; a successful `/test` records `TestSent` and a second call is 200 with one row; a user on the waitlist or without accepted terms gets the existing 403 (guards come first); pairing a device (the code path that sets `paired`) triggers a push spy for `onboarding` (`setPushSpy`).
- [ ] **Step 2: Run** `bun test src/onboarding-routes.test.ts` — expect FAIL.
- [ ] **Step 3: Implement** the routes, the shared `sendDeviceTest`, the store name and boot field `onboarding` (type `Ok<typeof dashApi.onboarding.$get>`), keeping the compile-time check of `STORE_NAMES` satisfied.
- [ ] **Step 4: Run** the new test, `bun test src/dash-data.test.ts src/client/stores.test.ts`, `bun run typecheck` — expect PASS.
- [ ] **Step 5: Commit** `feat: onboarding routes and store`.

### Task 3: Questionnaire surveys (four languages) and the question route

**Files:**
- Create: `surveys/onboarding-en.json`, `onboarding-he.json`, `onboarding-es.json`, `onboarding-pt.json` (format of `surveyDefinition` in `src/surveys.ts`, `credits: 0`, at most 3 questions: what they want to send, who to, how they found us; every option id identical across the four files)
- Modify: `config.ts` (`onboardingSurveys: Record<Lang, number | null>`, set after creation), `src/dash-data.ts`, `docs/agents/features.md`
- Test: extend `src/onboarding-routes.test.ts`

**Interfaces:**
- Consumes: `getSurvey`, `unavailable`, `submitSurvey`, `readAnswers`, `field`, `otherField` (`src/surveys.ts`); route file from Task 2.
- Produces: `GET /dash/onboarding/questionnaire` → `{ survey_id: number; questions: SurveyQuestion[] } | { skip: true }`; `POST /dash/onboarding/questionnaire` with the answer form (`field(q)` names) → `{ step }`, calls `submitSurvey(userId, surveyId, form)` then `recordStep(Questionnaire)` and notifies. When the language's survey is missing, closed, full or already answered, GET answers `{ skip: true }` after recording `QuestionnaireSkipped`.

- [ ] **Step 1: Failing tests**: GET returns the questions of the user's language survey (use `scripts/survey.ts`'s creation function or insert a survey row directly); a closed survey, an unconfigured language and an already-answered survey each give `{ skip: true }` and a `QuestionnaireSkipped` row; POST with invalid answers is 400 and writes nothing; a valid POST writes the response with zero credits granted and records `Questionnaire`; posting twice leaves one response.
- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement** the two routes; write the four JSON files (copy English meaning; Hebrew, Spanish, Portuguese translations following the glossaries atop `src/i18n/es.ts`/`pt.ts`); add `onboardingSurveys` to `config.ts` with `null` until created; document in `features.md` that the ids are set after `bun scripts/survey.ts surveys/onboarding-<lang>.json` is run on production (do not run it).
- [ ] **Step 4: Run** tests and typecheck — PASS.
- [ ] **Step 5: Commit** `feat: onboarding questionnaire`.

### Task 4: Pairing by code from the web

**Files:**
- Modify: `src/dash-data.ts`
- Test: `src/onboarding-routes.test.ts` (or `src/pairing.test.ts` pattern)

**Interfaces:**
- Consumes: `pairDevice(userId, input, baseUrl)` and `pairingStatus` in `src/api.ts` (method `"code"`), already used by MCP.
- Produces (web only, under `/dash/devices`): `POST /:id/pair-code` body `{ phone: string }` → `{ code: string; expires_in: number }`; `GET /:id/pairing` → `{ status: "paired" | "waiting" | "failed" | "none"; error?: string }`. Errors map to the codes the pairing UI needs: `invalid`, `rate`, `busy`, `full`, `duplicate`.

- [ ] **Step 1: Failing tests** with the worker client injected (see how `src/mcp.test.ts` fakes `pair_device`): a valid phone returns the code; an invalid phone is 400; the status route mirrors the worker's answer; another user's device is 404.
- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement** both routes as thin wrappers over `pairDevice` / the status function (each filters on `user_id`; no new ownership logic).
- [ ] **Step 4: Run** tests and typecheck — PASS.
- [ ] **Step 5: Commit** `feat: pair by code from the dashboard`.

### Task 5: The `<Onboarding />` component (mobile first)

**Files:**
- Create: `src/client/components/Onboarding.tsx` (shell, progress, step switch), `OnboardingQuestionnaire.tsx`, `OnboardingPair.tsx`, `OnboardingTest.tsx`, `src/client/onboarding-api.ts` (the interface and the real adapter), `src/client/onboarding.test.ts`
- Modify: `src/i18n/index.ts` (`dash.onboarding` strings: titles, helper text, deviceName, buttons, progress "Step {n} of 4", errors for every code in Tasks 2 and 4), `src/i18n/{en,he,es,pt}.ts`, `public/css/*.css` (find the dashboard stylesheet with `grep -rn "pair-steps" public/css`)

**Interfaces:**
- Produces (`src/client/onboarding-api.ts`):
  ```ts
  export type OnboardingState = { step: "pair" | "questionnaire" | "test"; device_id: number | null; phone: string | null }
  export interface OnboardingApi {
    state(): Promise<OnboardingState>
    ensureDevice(): Promise<{ device_id: number }>
    questions(): Promise<{ survey_id: number; questions: SurveyQuestion[] } | { skip: true }>
    answer(form: Record<string, string | string[]>): Promise<void>
    skipQuestionnaire(): Promise<void>
    pairCode(deviceId: number, phone: string): Promise<{ code: string; expires_in: number }>
    pairingStatus(deviceId: number): Promise<{ status: "paired" | "waiting" | "failed" | "none"; error?: string }>
    openQrSocket(deviceId: number, on: (msg: { type: "qr"; qr: string } | { type: "paired" } | { type: "error"; code: string }) => void): () => void
    sendTest(): Promise<{ ok: true } | { error: string }>
    skipTest(): Promise<void>
  }
  export const realOnboardingApi: OnboardingApi // Hono RPC + the pairing WebSocket of Pairing.tsx
  export const prefersCodePairing = (): boolean // true on a phone: matchMedia("(pointer: coarse)") and a narrow viewport
  ```
- Component: `export function Onboarding({ api, state, onAdvance }: { api: OnboardingApi; state: OnboardingState; onAdvance: () => void })`. It owns no store; `onAdvance` asks the host to refetch (real: `stores.onboarding.refetch()`; dummy: its own state).

- [ ] **Step 1: Failing tests** in `src/client/onboarding.test.ts` (pure logic only, as the other client tests do): `prefersCodePairing` is true for a coarse pointer and false for a fine one; a helper `pairMode(prefers, userChoice)` returns the user's toggle over the default; `testAfterFailure(result)` shows Skip only after an `{ error }` result.
- [ ] **Step 2: Run** `bun test src/client/onboarding.test.ts` — FAIL.
- [ ] **Step 3: Implement** the adapter and the pure helpers; then the components: full-viewport single column, one primary action per step, large touch targets, progress "Step n of 4" (sign-in counts as step 1 done). Pair step: phone number field → code shown big in 4+4 groups with the WhatsApp instructions (reuse `dash.pairing` strings and the `Step` renderer from `Pairing.tsx`, extracted to a shared file), polling `pairingStatus` every `ONBOARDING_PAIR_POLL_MS` (new limit), a toggle "scan a QR code instead" showing the QR (QR rendering moved out of `Pairing.tsx` into a shared `qr.ts`, no new `dangerouslySetInnerHTML`). Default to code on phones and QR on desktop. Questionnaire: one card per question using `SurveyQuestion`, a visible Skip. Test: "Send a test message to your WhatsApp", success state, retry, Skip after a failure; `too_soon` shows the wait message, not a failure.
- [ ] **Step 4: Run** tests, `bun run typecheck`, `bun run build:client` — PASS. Strings in four languages (`bun test src/i18n` checks shape).
- [ ] **Step 5: Commit** `feat: onboarding component`.

### Task 6: The gate, and removal of the old Setup lock (client)

**Files:**
- Modify: `src/client/components/App.tsx`, `Setup.tsx`, `FooterNotice.tsx`, `StatusBar.tsx`, `src/client/derived.ts`, `src/client/derived.test.ts`, `src/i18n/index.ts` + four language files (remove `dash.setupNeeded`), CSS (remove `.setup-needed`), `src/client/stores.ts` if needed
- Test: `src/client/derived.test.ts`

**Interfaces:**
- Consumes: `stores.onboarding` (Task 2), `Onboarding`, `realOnboardingApi` (Task 5).
- Changes: `openTab(hash: string): TabId` (no `setUp` parameter; unknown hash → `"contacts"`; the first tab of `TAB_IDS` stays `setup`, so use `TAB_IDS.find(...) ?? "contacts"`, and rename nothing else). `isSetUp` is deleted from the client.

- [ ] **Step 1: Update `derived.test.ts`**: delete the `isSetUp` test; change the `openTab` tests to the one-argument form (known hash, unknown hash, empty hash → `contacts`).
- [ ] **Step 2: Run** `bun test src/client/derived.test.ts` — FAIL.
- [ ] **Step 3: Implement**: in `App.tsx`, when `stores.onboarding.use().data.step !== "done"` return `<Onboarding api={realOnboardingApi} state={…} onAdvance={() => stores.onboarding.refetch()} />` instead of the shell (the server's `currentStep` returns `done` for finished users, so the client type for the gate is the union with `"done"`; adjust `OnboardingState` accordingly); remove the locked tab logic, `setUp` usage in `Setup.tsx`, `FooterNotice.tsx`, `StatusBar.tsx` (links always work), the `setupNeeded` strings and CSS.
- [ ] **Step 4: Run** `bun test src/client`, `bun run typecheck`, `bun run build:client` — PASS.
- [ ] **Step 5: Commit** `feat: onboarding gate replaces the setup lock (client)`.

### Task 7: Remove the Setup lock on the server

**Files:**
- Modify: `src/api.ts` (delete `isSetUp`, `assertSetUp` and its calls, `SetupRequiredError`), `src/mcp.ts` (the `SetupRequiredError` message), `src/app.tsx` (Google contacts import redirect at the `contacts=1` branch: start the import without the check), `src/test-util.ts` (`makeSetUpUser` keeps working; fix its comment), `job/reminders.ts` (comment only), `docs/agents/features.md`, `docs/agents/dashboard.md`
- Delete: `src/setup-required.test.ts`; fix every other test asserting `device_not_paired` for writes before pairing (`grep -rln "SetupRequired\|device_not_paired" src worker job`, notably `api.test.ts`, `mcp.test.ts`, `api-routes.test.ts`, `terms.test.ts`, `welcome-email.test.ts`, `user-lang.test.ts`)

- [ ] **Step 1: Delete `setup-required.test.ts`**; change the other tests so a user with no device can add contacts and templates (assert the new behaviour once in `api.test.ts`: `addContact` for a user with no device succeeds).
- [ ] **Step 2: Run** `bun test` — expect FAILs only where code still refuses.
- [ ] **Step 3: Remove** the server pieces listed. `DeviceNotPairedError` stays (sending still needs a paired device).
- [ ] **Step 4: Run** `bun test` and `bun run typecheck` — all PASS.
- [ ] **Step 5: Commit** `refactor: remove the server-side setup lock`.

### Task 8: The dummy page

**Files:**
- Create: `src/dummy-onboarding.tsx`, `src/client/dummy-onboarding-api.ts`, `src/dummy-onboarding.test.ts`
- Modify: `src/client/main.tsx` (mount `<Onboarding api={dummyOnboardingApi}>` when the boot JSON has `dummy: true`), `src/app.tsx` (`PAGES` and routes, with the `/<lang>` prefix), `docs/agents/public-pages.md`

**Interfaces:**
- Consumes: `OnboardingApi` (Task 5), the client bundle (`/build/main.js`, assets via `asset()`).
- Produces: `GET /dummy-onboarding` and `/<lang>/dummy-onboarding`: public (no session needed), `X-Robots-Tag: noindex`, `Cache-Control: no-store`, not in the sitemap, same `Layout` and bundle as the dashboard. Boot JSON `{ dummy: true, env: { lang, assets, … }, step }`. `?step=questionnaire|pair|test`, `?mobile=1` and `?desktop=1` force step and pairing default. `dummyOnboardingApi(initial: OnboardingState): OnboardingApi` is in memory: three sample questions, a fixed sample code and QR string, `pairingStatus` returns `waiting` then `paired` after `DUMMY_PAIR_MS`, `sendTest` succeeds (the first call can fail when `?fail=1` to preview the retry), nothing leaves the browser.

- [ ] **Step 1: Failing tests**: the page is 200 for an anonymous request in each language with `noindex` and `no-store`; the boot JSON has `dummy: true`; a source check that `dummy-onboarding-api.ts` does not import `hono/client`, `./api` or `fetch` (read the file text); the in-memory API walks `questionnaire → pair → test` and `sendTest` with `fail` fails once.
- [ ] **Step 2: Run** `bun test src/dummy-onboarding.test.ts` — FAIL.
- [ ] **Step 3: Implement** the route, the adapter and the `main.tsx` branch.
- [ ] **Step 4: Run** tests, typecheck, `bun run build:client`; then `bun run dev` and open `/dummy-onboarding` at a phone width and a desktop width in every language (`/he/dummy-onboarding` for RTL); report what was seen.
- [ ] **Step 5: Commit** `feat: public dummy onboarding page`.

### Task 9: Meta steps and PostHog funnel events

**Files:**
- Modify: `src/meta.ts` (`FunnelEvent`, `TEST_EVENTS`), `job/meta.ts` (`MetaStep`, `FIRST`), `src/posthog.ts` (`AnalyticsEvent`), `src/dash-data.ts` (calls), `docs/facebook-ads.md`, `docs/analytics.md`
- Test: `job/meta.test.ts`, `src/posthog-events.test.ts`

**Interfaces:**
- `MetaStep` gains `OnboardingQuestionnaire: 5, OnboardingTest: 6, OnboardingDone: 7`; `FunnelEvent` gains the same three names (the Meta custom event names). `FIRST` entries read `onboarding_steps`: questionnaire = min `at` of steps 1 or 2; test = step 3 only; done = step 5.
- `AnalyticsEvent` gains `"onboarding_step" | "onboarding_done"`; `track(c, "onboarding_step", { step: "questionnaire" | "questionnaire_skipped" | "pair" | "test" | "test_skipped", lang })` is called in the onboarding routes after the row is written (and `onboarding_done` when `currentStep` first inserts `Done`). The `pair` PostHog event is sent by the request in which `currentStep` first inserts the `Paired` row (`currentStep` returns whether it did, via an extra field `newlyPaired?: true` in its internal result; its public return type stays `OnboardingStepName`, so expose it as `currentStepDetail(userId): Promise<{ step: OnboardingStepName; newlyPaired: boolean; newlyDone: boolean }>` and have `currentStep` call it).

- [ ] **Step 1: Failing tests**: `job/meta.test.ts` — a `meta_users` account with a `Questionnaire` row gets `OnboardingQuestionnaire` sent once (re-run sends nothing); a skipped one is also reported; `TestSkipped` alone is not a `OnboardingTest`; `Done` gives `OnboardingDone`; an EU or GPC account (no `meta_users` row) gets none. `posthog-events.test.ts` — each onboarding route sends one event with the step and language and no email or user id.
- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement** the enum values, `FIRST` entries, events and docs (add the new rows to the tables in both docs; in `analytics.md` note that cookieless PostHog identifies a visitor by a daily hash, so the funnel insight is per day; create the insight through PostHog's MCP only when the user asks).
- [ ] **Step 4: Run** `bun test job/meta.test.ts src/posthog-events.test.ts src/onboarding.test.ts` and typecheck — PASS.
- [ ] **Step 5: Commit** `feat: report onboarding steps to Meta and PostHog`.

### Task 10: Reminder emails by stuck step

**Files:**
- Modify: `job/reminders.ts`, `src/email-templates.tsx` (`Reminder`, `REMINDER_TABS`), `src/limits.ts` + `docs/limits.md` (`REMINDER_DELAY_DAYS`), `src/i18n/index.ts` + four files (`emails.reminders.questionnaire`, `.test`: subject, title, body, cta), `docs/agents/features.md`
- Test: `job/reminders.test.ts`, `job/emails.test.ts` if it renders reminders

**Interfaces:**
- `ReminderEmail` gains `OnboardingQuestionnaire: 6, OnboardingTest: 7`; `Reminder` gains `"questionnaire" | "test"`; `REMINDER_DELAY_DAYS` gains `questionnaire: 1, test: 1`. Rules in `due()`: questionnaire — `since` = first `paired_at`, missing = paired and no step 1/2; test — `since` = the `at` of the questionnaire step (1 or 2), missing = paired and no step 3/4. The existing `contacts`, `schedule` and `app` rules gain `and` a `Done` row (users in onboarding get onboarding emails only). The `pair` reminder stays as is. All links point to `/dash` (the gate shows the right step); `REMINDER_TABS` for the new ones is the empty hash.

- [ ] **Step 1: Failing tests**: a paired user without a questionnaire step, 1+ day after pairing, gets the questionnaire email once, in their `lang`, with the unsubscribe link; an opted-out user gets none; a user with `Questionnaire` and no test step gets the test email; a user with `Done` gets neither; a user in onboarding (no `Done`) with a contact does not get the `schedule` reminder.
- [ ] **Step 2: Run** `bun test job/reminders.test.ts` — FAIL.
- [ ] **Step 3: Implement** rules, templates, strings (four languages) and constants.
- [ ] **Step 4: Run** reminders and emails tests, `bun test src/i18n`, typecheck — PASS.
- [ ] **Step 5: Commit** `feat: onboarding reminder emails`.

### Task 11: Admin funnel, docs and final checks

**Files:**
- Modify: `src/admin-stats.ts` + `src/admin.tsx` (a table: users that reached each step: signed up, paired (`Paired` row), questionnaire, test, done; last 30 days by signup), `src/admin-stats.test.ts`, `docs/agents/features.md`, `docs/agents/dashboard.md`, `CLAUDE.md` (one line under "Read before working": onboarding gate; and fix the "Setup lock" mentions), `docs/cookies.md` (confirm no change needed; do not edit)

- [ ] **Step 1: Failing test** in `admin-stats.test.ts`: counts per step for users created in the window, from `onboarding_steps` and `devices`.
- [ ] **Step 2: Run** — FAIL. **Step 3: Implement** the query and table. **Step 4: Run** the whole suite: `bun test` and `bun run typecheck` and `bun run build:client` — all PASS.
- [ ] **Step 5: Rewrite the docs** (`features.md` "Setup required" and `dashboard.md` "Setup lock" become "Onboarding": gate rule, steps, resume, the dummy page, reminders, Meta and PostHog events).
- [ ] **Step 6: Rerun the walkthroughs in every language** (the project rule after UI changes: see `docs/agents/public-pages.md` for the command) and report any that changed.
- [ ] **Step 7: Commit** `docs: onboarding` — and tell the user what must happen on production: apply `migrations/2026-12-13-onboarding.sql`, run `bun scripts/survey.ts surveys/onboarding-<lang>.json` for each language and set the ids in `config.ts`, deploy `web` (the dummy page appears with it; `app.yml` is not applied by a push).
