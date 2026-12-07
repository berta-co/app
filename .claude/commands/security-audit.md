---
description: Audit the whole codebase for security vulnerabilities and report verified findings
argument-hint: "[area or path to limit the audit to]"
---

Run a security audit of this project. Scope: $ARGUMENTS (if empty, the whole project: the code as it is now, not only the pending changes).

## Rules

- Read-only: do not change code, commit, or push. Report, then ask which findings to fix.
- Never touch production: no requests to berta.co, no connections to the live database, bucket, Dodo, Firebase, Resend or Discord. Reproduce issues only with `bun test` and throwaway local resources (see CLAUDE.md, Testing). Put proof-of-concept files in the scratchpad.
- Never print secret values (from `.env`, `config.ts`, `app.yml`, git history). Name the key and the file or commit.
- Read `CLAUDE.md` first. It describes the intended security model; check that the code really enforces it. A documented accepted risk is not a finding, unless its impact is worse than described.
- The checklist below is a starting point, not the limit. File names can be stale: enumerate every route, WebSocket, MCP tool and webhook from the code, and audit anything new.

## Checklist

1. **Authentication and sessions**: Google OAuth login (state/CSRF, redirect URI, `safeNext` open redirects), session cookie signing, flags, expiry and logout (`src/session.ts`, `src/auth.ts`, `src/app.tsx`).
2. **Authorization / IDOR**: every query on a user-reachable table filters on `user_id` in SQL, including joins, updates, deletes, batches and ids taken from input (a child must not point at another user's parent). Cover `src/api.ts`, `src/api-routes.ts`, `src/dash.tsx`, `src/dash-data.ts`, feedback (no author exposed), push tokens.
3. **CSRF and cross-origin**: every cookie-authenticated write (`/api`, `/dash`, `/oauth/authorize`, `/feedback`, checkout, logout), CORS, the Origin check on `/wa/pair`, `postMessage` / `BroadcastChannel` / service worker messages.
4. **OAuth server and MCP** (`src/oauth.tsx`, `src/mcp.ts`): redirect URI validation at registration and authorize, PKCE, code single use and expiry, refresh token rotation and reuse, consent clickjacking and client name spoofing, token audience and revocation, tool annotations, prompt injection through stored content.
5. **Worker** (`worker/`, `src/worker-auth.ts`, `src/worker-client.ts`, `app.yml`): HMAC coverage, replay, timing-safe comparison, private port exposure, pairing authorization for the requested `device_id`, session mix-up between users, Baileys credentials in the database.
6. **Injection and XSS**: raw SQL fragments, every `raw()` and `innerHTML` and what flows into it (including i18n `html` strings and embedded JSON in the `/dash` shell), email templates, Discord messages, URL/header injection, `src/template.ts`.
7. **Uploads and media** (`src/media.ts`, `src/media-store.ts`, `src/upload-token.ts`): size checks before buffering, content type and decoder limits, token forgery and reuse, object key control, referencing another user's `image_id`, deletion of shared objects.
8. **Money and limits** (`src/billing.ts`, `src/quota.ts`, `src/credits.ts`, `src/should-send.ts`, `src/runs.ts`): webhook signature and timestamp, idempotency, `confirmCheckout` ownership, test vs live mode, race conditions that bypass quotas or credits, negative or huge inputs.
9. **Abuse and denial of service**: rate limits (sending, test messages, OAuth registration, uploads, feedback, signup credits), unbounded bodies, lists, regexes and RRULE evaluation, session eviction by one user, third-party cost amplification.
10. **Web hardening**: security headers (CSP, HSTS, frame-ancestors, nosniff, referrer), host header trust and redirects (`src/origin.ts`), error messages and logs that leak data, static file path traversal.
11. **Secrets, data and supply chain**: secrets in the tree, git history, Docker image (`.dockerignore`), client bundle; `bun audit`; vendored scripts in `public/`; database TLS verification; personal data retention and deletion; the Dockerfile user and base image.
12. **Google contacts import** (`src/google-contacts.tsx`): scope, state, cookie routing of the callback, token handling.

## Verify

For each candidate, trace the path from attacker input to impact and check for mitigations elsewhere. Reproduce it with a local test when practical. Drop what you cannot support; list what looks plausible but unproven separately and say what would confirm it. Run `bun test` once and report failures related to security.

## Report

Rank findings by severity (Critical, High, Medium, Low). For each one:

- **Title** and severity
- **Location**: `file:line`
- **Attack**: who the attacker is (anonymous, signed-in user, MCP client, ...), the steps, and the impact
- **Evidence**: confirmed (how) or plausible
- **Fix**: the smallest change that closes it

End with what was checked and found sound, and what was not covered (e.g. production configuration that cannot be seen from the repo). If there are no findings, say so; do not pad the report.
