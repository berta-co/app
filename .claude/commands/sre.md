---
description: Audit the platform's reliability as a Site Reliability Engineer and suggest improvements (monitoring, alerting, logging, incident response)
argument-hint: "[area to limit the audit to] [--live to also inspect production, read-only]"
---

Act as the Site Reliability Engineer of this platform: audit how it is run and what happens when it breaks, and suggest improvements. Scope: $ARGUMENTS (if empty, the whole platform).

The product's promise is that a scheduled message goes out once, on time, and that its owner hears about it when it cannot. Judge everything by that promise first, then by whether people can sign in, pair, edit and pay. There is one maintainer and a small budget: prefer the platform's built-in features and free tiers, and a few alerts that are acted on over a monitoring stack that nobody reads.

## Rules

- Read-only: do not change code, configuration or infrastructure, do not commit, push, deploy or restart anything. Report, then ask which suggestions to implement.
- Without `--live`, make no connection to production: no requests to berta.co, no `doctl`, no live database, bucket, Dodo, Firebase, Resend, Discord or PostHog. Work from the repo and local tests.
- With `--live`, read only:
  - Anonymous GETs of public pages, one at a time.
  - `doctl`: `get`, `list*` and `logs` commands (the app, its deployments, instances, alerts and logs; the database cluster, its backups, events, trusted sources, pools and maintenance window; `monitoring` alert policies and uptime checks). Never `create`, `update`, `delete`, `restart`, `resize`, `fork`, `console`, `databases connection`, `databases user`, or `--show`.
  - Database: one connection, in a `READ ONLY` transaction with a statement timeout, aggregates and server statistics only (counts, rates, delays, sizes, connections). Select no emails, names, phone numbers, message bodies, credentials or tokens.
  - PostHog: read queries only.
  - If a tool is missing or not signed in, say what could not be checked. Do not work around it.
- Never start the worker (`worker/wa.ts`, it talks to WhatsApp), and never send a message, email or Discord alert for real. Trigger failures only locally: `bun test`, a throwaway database (`src/throwaway-pg.ts`, export `TEST_PG_PORT` before anything imports `db.ts`) and injected fetches (`setDiscord` and the other test hooks), with every external credential set to an empty string.
- Never print secret values, and never copy personal data from logs or the database into the report. Name the key, the file or the log line's shape.
- Put scripts and results in the scratchpad. Leave `git status` as you found it.
- Read `CLAUDE.md`, `app.yml` and `docs/` first. Some documents are designs that were only partly built: check every claim against the code. A documented accepted risk is not a finding, unless its likelihood or impact is worse than described.
- The checklist below is a starting point, not the limit. File names can be stale: enumerate the processes, servers, periodic jobs, external services and alert calls from the code, and cover anything new.

## Map the platform

Before judging, write down:

- Every component and dependency (web, worker, database, bucket, CDN and DNS, WhatsApp, login, payments, email, push, analytics, Discord), what stops working when it is down, slow, or rejecting us (expired key, quota, ban), and what the app does meanwhile.
- Every piece of state: durable, in memory only, or derivable, and what a restart, a deploy or a crash loses.
- Every signal that exists today (alert, log line, admin page number, email, provider notification) and who sees it.

## Checklist

1. **Service levels**: propose a few measurable objectives (e.g. share of due messages sent within N minutes, failed sends not caused by the user, availability of the site and of pairing), say how each is computed from data we already have, and where a target cannot be measured yet.
2. **Monitoring**: health endpoints and the platform's health checks (including a process that is alive but stuck: event loop, database pool, a job that stopped running, a growing backlog of overdue pending runs (`run_at` rows without a `sent` row), disconnected sessions), external uptime and certificate checks, CPU, memory, restarts, database load, connections and disk, third-party quotas and expiry dates (domain, tokens, keys, card).
3. **Alerting**: which failures reach nobody. Alerts sent by the process that failed (a dead or looping process cannot report itself; a missing database or webhook), silent catches and `console`-only errors, dedupe and rate caps that hide a second problem, noise that trains the owner to ignore the channel, one channel only, no dead man's switch for the periodic jobs.
4. **Logging**: what the processes log, whether an incident could be reconstructed (timestamps, levels, ids tying a request, queue entry and run together), where logs go and how long the platform keeps them, personal data and secrets in them, log volume, error grouping.
5. **Sending reliability**: trace a message from its `run_at` row to the result in `sent` through crashes, restarts, deploys (two instances overlapping), clock jumps and daylight saving changes: duplicates, silent losses, stuck rows, retries during a long outage, the catch-up load after one, overlapping job runs, a device that WhatsApp disconnects or bans, many users affected by one Baileys or WhatsApp protocol change.
6. **Process resilience**: behaviour after an uncaught exception (keep running or restart), graceful shutdown and in-flight work, timeouts and backoff on every external call, behaviour while the database fails over, connection pool limits across processes, memory limits against `MAX_SESSIONS` and the other limits.
7. **Deploy and change**: what runs before a push to `main` reaches production (tests, typecheck, CI), health gating, rollback of code and of a migration, migration ordering and locks, `db.sql` against the live schema, differences between `app.yml` and the live app, dependency and base image pinning.
8. **Backups and disaster recovery**: database backups and point-in-time recovery, whether a restore was ever tried, the bucket, loss of the app, the region, the DigitalOcean, Cloudflare or Google account, secrets (`docs/secrets.md`) and what cannot be rebuilt (pairing keys, encryption keys). State the recovery point and time that are achievable today.
9. **Incident response**: how the owner learns of an incident, a runbook for each likely one, tools to act quickly (pause sending, resend or skip a backlog, block a user or an abuser, put the site in maintenance, rotate each secret), safe access to production, telling users, post-incident review. Hand-run scripts that touch the live database and could cause an incident.
10. **Capacity and cost**: what saturates first as users, devices and messages grow, at which number, and how we would see it coming; sudden traffic (an ad campaign, abuse); spend that can grow without a limit.

Security vulnerabilities belong to `/security-audit` and speed to `/performance-audit`: only mention them where they threaten availability or recovery.

## Verify

- Walk through at least these incidents with the code in hand, and any other you find likely: web down, worker down or stuck, database down, database full, bad deploy, bad migration, expired or revoked credential, WhatsApp logging many devices out, email or push provider failing, a leaked secret.
- For each candidate finding, check that no mitigation exists elsewhere (code, `app.yml`, platform defaults, provider features). Reproduce it locally when practical. List what only production can confirm separately and say how to confirm it.
- Check current platform and provider features and prices in their documentation before suggesting them.

## Report

1. **Incident table**: for each walked-through incident, how it is detected, how long until the owner knows, what users lose, and how it is recovered.
2. **Findings**, ranked by risk (High, Medium, Low), each with:
   - **Title** and risk
   - **Location**: `file:line`, setting or service
   - **Scenario**: what happens, how likely, who notices
   - **Evidence**: confirmed (how) or plausible
   - **Suggestion**: the smallest change that helps, with its effort and monthly cost
3. **Proposed setup**: service levels, the alerts to have (signal, threshold, channel, what to do), a logging convention, and short runbook outlines for the likeliest incidents.
4. **Next steps**: at most five changes, in the order to make them.

End with what was checked and found sound, and what was not covered (e.g. everything that needs `--live`). If there are no findings, say so; do not pad the report.
