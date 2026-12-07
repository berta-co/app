# Sending (spec `docs/scheduling.md`; migration `docs/scheduling-cutover.md`)

- A **run** is a `run_at` row; its result is the `sent` row with the same id (`sent`/`failed`/`missed`); none = pending. Once handed to WhatsApp it is never sent again; it is `sent` only on WhatsApp's ack (error = `rejected`, silence = `send_timeout`). Sent messages are kept in `wa_messages` for resend requests.
- **Planning** (`src/planning.ts`): `planSchedule` locks the schedule and inserts the next run unless completed, paused, unpaired, opted out or already having a future run; no next date ⇒ `completed` (only planning sets it). After commit `queueRuns` (`src/dispatch.ts`) pushes runs due within `LOOKAHEAD_MS`.
- **Send job**: `planAll`, `markMissed` (over `RUN_LATE_MS` late), push pending runs to `/v1/enqueue`, heartbeat. Re-pushing is harmless and is the retry mechanism.
- **Worker** (`worker/sending.ts`, `run-queue.ts`): in-memory queue, one at a time per device with `SEND_GAP_MS`. `process-run.ts`: `shouldSend` (`src/should-send.ts`) → `resolve` (message built as of now) → connect → send → `recordResult` (`src/runs.ts`).
- **Retries** only what certainly wasn't sent: pre-send errors record nothing. Permanent failures (blank, missing image, opted out, unpaired/logged out, rejected, no credits, daily limit) are recorded `failed`. A result that can't be written is retried until it is. Failed/missed are free and don't pause or email (except credits and logout).
- **Deploys**: only the holder of the Postgres send lock (`worker/leader.ts`) sends; on SIGTERM it drains, saves keys, releases. Accepted duplicate risk: crash, lost lock or overrun drain between send and record.

## Groups

A run belongs to a contact's schedule (`run_at.schedule_id`), a group's (`group_schedule_id`) or neither (one-time). `runsWithSource` (`src/runs.ts`) joins all of them; anything that reads or pauses schedules must cover both tables (`planAll`, `pauseAll`, `dropPending(..., "group_schedule_id")`). A group run's `to` and stored `recipient_phone` are the group id (`…@g.us`).

