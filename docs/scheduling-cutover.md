# Cutover to run_at and sent

The release that sends through `run_at` and `sent` (docs/scheduling.md) needs its data moved first. The owner does this,
once, against the live database. Credit balances and "never send a message twice" depend on it, so follow it in order.

| File | What it does |
|---|---|
| `migrations/2026-12-02-runs-check.sql` | Read-only pre-checks |
| `migrations/2026-12-02-runs.sql` | Creates `run_at` and `sent`, copies the old rows, renames `next_run`, `attempts`, `credit_spends` to `old_*` |
| `migrations/2026-12-02-runs-rollback.sql` | Undoes it, for the previous release |
| `migrations/2026-12-09-drop-old-sending.sql` | About a week later: drops what is left of the old system |

All four are tested on the old schema by `migrations/runs.test.ts` (`bun test migrations/runs.test.ts`, throwaway
database). `bun migrations/apply.ts <file>` runs a whole file in one transaction against the database in `.env`
(the live one): any error rolls everything back.

## What the migration does with the old rows

- **Credits.** Every `credit_spends` row becomes one `sent` row with status `sent`, the same user and time. If its attempt
  still exists, it also gets a run (`run_at`) with the attempt's id, at the occurrence (`scheduled_for`), the text as sent
  and the contact's current name and phone. Otherwise (sent while its schedule, contact or device was deleted, or the
  attempt was deleted with them since) the result has no run. The migration fails unless each user's `sent` results equal
  their old spends.
- **Several tries for one occurrence** (one schedule and `scheduled_for`, or one device, contact and `scheduled_for` for a
  one-time message): sent after failures gives one run, the sent one. Only failures, with no `next_run` row left, gives
  one run with result `failed`, from the latest try (its id, text, error and time). Failed history never becomes pending.
- **`next_run` rows** become pending runs at their `run_at` (a retry's moved time; its earlier failed tries leave no
  run). A one-time message keeps its device, contact, text and image. Not copied: a row whose occurrence was already sent
  (the old worker would have dropped it) and a row of a paused schedule (pausing drops the pending runs).
- **Late rows.** A row overdue by more than 1 hour (`RUN_LATE_MS`) would never be sent by the new worker: it gets its run
  and the result `missed` at once, as the planner would do (the planner only looks back 7 days). The migration refuses
  to run while a row is due within 2 minutes or overdue by less than 24 hours: the old worker may be sending it right
  now, and its result could no longer be written. So after the cutover nothing old is pending but rows due in the future.
- **Ids.** Copied runs keep their attempt's id; every other id is taken from the `run_at` sequence after the largest
  attempt id, so nothing collides and new runs go on from there.
- **Schedules.** Unchanged. Those paused by a failed send (`pause_error`) or for lack of credits (`credits_paused`) stay
  paused: the new release no longer resumes schedules when credits are bought, so their owners resume them.
- **Old tables** are renamed `old_next_run`, `old_attempts`, `old_credit_spends`, so the old code fails instead of
  sending. A later migration drops them (`migrations/2026-12-09-drop-old-sending.sql`, about a week later).

The migration first takes an exclusive lock on the three old tables, held for its few seconds, and gives up after 30 s
waiting for it (`lock_timeout`). Its checks and the split between pending and missed are measured from the moment it holds
the lock (`clock_timestamp()`), not from when its transaction began. A lock timeout or deadlock error only means it should be run again. Running it a second time fails
at once (`relation "next_run" does not exist`: it is renamed by then) and changes nothing.

## Pre-checks

Pick a quiet time. Connect with the read-only option (the URI comes from the DigitalOcean control panel, Databases →
`wacron-pg` → Connection details, or `doctl databases connection <db-id> --format URI --no-header`):

```sh
PGOPTIONS='-c default_transaction_read_only=on' psql "<uri>" -f migrations/2026-12-02-runs-check.sql
```

| Check | Expect |
|---|---|
| `due_within_1h` | 0. Otherwise wait, or pick another time: nothing is sent between the migration and the new release |
| `overdue_24h` | 0 (the old send job records these as missed; the migration does too) |
| `sent_without_spend` | 0, else the migration stops. Such a message was sent but never charged. Running `migrations/2026-11-24-credit-spends-backfill.sql` charges each of them now: one credit off its owner's balance, dated when it was sent. Decide that knowingly (look at the rows and users first); the alternative is to leave the migration stopped and ask for a change to it |
| `spend_mismatch` | 0, else the migration stops: look at the rows before going on |
| `run_time_collision` | 0, else the migration stops on `run_at_schedule_id_at_key` |
| `max_attempt_id` | far below 2147483647 (`run_at_id` is an `int`) |
| `credits_used`, `spends_without_attempt`, `pending_runs` | Note them, to compare afterwards |
| `next_run_dropped` | 0 expected; rows of paused schedules or of an occurrence already sent |
| `credits_paused`, `pause_error` | Schedules that stay paused; consider telling the `credits_paused` users to resume them after buying credits |
| `unplanned_active` | 0 right after a send job (the old planner plans every such schedule). Others are planned by the new planner from now |
| `long_transactions` | 0 |

## Cutover

1. Wait for a send job to finish (`doctl apps logs <app-id> send`; it runs at :00, :15, :30 and :45), so that the old
   planner has just planned everything, then run the pre-checks again at once.
2. Within the same quarter hour, apply the migration:
   ```sh
   bun migrations/apply.ts migrations/2026-12-02-runs.sql
   ```
   It prints `applied migrations/2026-12-02-runs.sql`. Any error left the database as it was: fix the cause and run it
   again. If it keeps refusing with `a next_run row is due`, that row is due now or overdue by less than 24 hours, and
   the old worker may be sending it. Find it (`SELECT * FROM next_run WHERE run_at <= now() + interval '2 minutes'`).
   Normally the old worker sends or records it within minutes; if its device cannot connect, the row moves on with
   each retry (10, then 30 minutes) and is dropped after the third try. Check the old worker's log
   (`doctl apps logs <app-id> worker`) and Discord. If the worker is not working it off, the row only stops counting
   once it is 24 hours overdue (the migration then records it as missed): either wait for that, or fix the old worker
   first.
3. At once, merge the release into `main` and push. Every component builds and deploys from `main`
   (`deploy_on_push`): `web`, `worker` and the jobs. `app.yml` does not change in this release, so nothing has to be
   applied (`docs/monitoring.md`, "Applying app.yml").
4. Until both services are deployed, expect errors and no sending: the old `web` fails on the dashboard and the API, the
   old worker and jobs fail on the missing tables (Discord alerts, `/healthz/deep` answering `database`). Nothing is
   lost: due runs are sent when the new worker is up, if they are under 1 hour late. A one-time message sent in that
   window is refused with an error.
5. Watch the new worker take over: `doctl apps logs <app-id> worker --follow` shows `worker: holding the send lock` once
   the old one has stopped (it drains for up to 90 s). The new worker then queues the pending runs itself.
6. Run one send job: wait for the next quarter hour (`doctl apps logs <app-id> send`), or run it at once from the
   `web` component's console (control panel → the app → Console, or `doctl apps console <app-id> web`):
   `bun job/send.ts`. It must end without an error.
7. `curl -s https://berta.co/healthz/deep` answers `{"ok":true}`.
8. Send a test: the Setup tab's "Send test message" (the worker and WhatsApp), then a one-time message to your own
   number (`send_message` from a connected assistant, or `POST /api/send`): it goes through `run_at` and `sent`, costs
   one credit and shows as sent in the dashboard's Analytics and Usage history.
9. Post-checks, read-only as above:
   ```sql
   SELECT (SELECT count(*) FROM sent WHERE status = 'sent') AS credits_used_now,
          (SELECT count(*) FROM old_credit_spends) AS credits_used_before;  -- equal, plus the test message
   SELECT r.* FROM run_at r WHERE NOT EXISTS (SELECT 1 FROM sent s WHERE s.run_at_id = r.run_at_id) ORDER BY at;  -- pending
   ```

## Rollback

Only while nothing was sent on the new tables: a message sent there would lose its charge and its history, and the
rollback refuses (`messages were sent on the new tables`). Past that point, fix forward. So check before touching
anything, read-only as in "Pre-checks":

```sql
SELECT (SELECT count(*) FROM sent WHERE status = 'sent') AS sent_now,
       (SELECT count(*) FROM old_credit_spends) AS sent_before;
```

The two must be equal. If they differ, messages were sent on the new tables: do not start.

1. Stop the new worker by deploying the previous release: revert the merge on `main` and push, or control panel → the
   app → Activity → the previous deployment → Rollback. A control-panel rollback leaves `main` as it was, so also revert
   the merge on `main` and push: otherwise the next push or deployment brings the new release back. The new worker gets
   `SIGTERM`, sends nothing more, records the sends in progress (up to 90 s) and releases the send lock. Its log
   (`doctl apps logs <app-id> worker`) shows `worker: stopping`, then the old worker's `worker: holding the send lock`.
   The old processes fail on the renamed tables until step 2, so do it at once: nothing is sent meanwhile.
2. `bun migrations/apply.ts migrations/2026-12-02-runs-rollback.sql`. It renames `old_*` back (their constraints,
   indexes and identity sequences went with them unchanged), drops `run_at` and `sent`, and keeps the old system from
   sending what the new one already decided: an old `next_run` row whose run got a result is deleted, a schedule run
   recorded `failed` or `missed` gets an old failed attempt (so the old planner plans after it), and the rows of
   schedules paused since are deleted.

   It also refuses while a run without a result is due (from 75 minutes ago to 2 minutes ahead): the new worker could
   still be sending it. Once step 1 is done nothing is on its way, but those runs stay pending, and the refusal lasts
   until they are 75 minutes old. To go on at once, record them as missed (neither system then sends them), with a
   normal (not read-only) session, then apply the rollback again:
   ```sql
   INSERT INTO sent (run_at_id, user_id, status)
   SELECT r.run_at_id, r.user_id, 'missed' FROM run_at r
   WHERE r.at <= clock_timestamp() + interval '2 minutes' AND NOT EXISTS (SELECT 1 FROM sent s WHERE s.run_at_id = r.run_at_id);
   ```
   This records every pending run due by then, also older ones that were never sent: neither system sends them.

   Do this only after step 1. If the new worker's log said `stopped with N send(s) in progress`, those messages may have
   gone out; recording them as missed keeps the old system from sending them again.

If the rollback refuses with `messages were sent on the new tables` (one went out after the count above, for instance
while the new worker was stopping), it changed nothing, and the old release cannot run on these tables: deploy the new
release again (undo the revert on `main` and push, or roll back to its deployment in the control panel) and fix forward.

What the rollback loses: runs written since the cutover (a one-time message still pending is not sent), and a schedule
edited since keeps its old `next_run` row, so its next message may go at the old time.

## Follow-ups with the release

- **Privacy policy** (`src/pages.tsx`): "A log of send attempts" and "The send log: until you delete the schedule,
  contact, template or device …" no longer hold. The text and recipient of a run go with its schedule, contact or device;
  the result (`sent`: status, error, time) stays as long as the account, as the credit history did.
- **Blog posts**: reword and publish with the release (`bun scripts/blog.ts publish <slug>`, live database):
  `best-ways-to-schedule-whatsapp-messages` and `send-schedule-whatsapp-messages-chatgpt`. They describe retries,
  pausing on a failed send and resuming on new credits, which are gone, and `stale_hours` now renders "1 hours".
- **A week later**: `bun migrations/apply.ts migrations/2026-12-09-drop-old-sending.sql` (drops the `old_*` tables and
  the `pause_error` and `credits_paused` columns, for good). After that the rollback is no longer possible.
