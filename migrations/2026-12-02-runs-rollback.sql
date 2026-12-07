-- Undoes migrations/2026-12-02-runs.sql, for the previous release (docs/scheduling-cutover.md, "Rollback"). First stop
-- the new worker by deploying the previous release, then at once apply this with `bun migrations/apply.ts` (one
-- transaction). Refused once a message was sent on the new tables: its charge and history would be lost. Runs written
-- since the cutover are dropped with run_at (a one-time message still pending there is lost). Not possible any more after
-- migrations/2026-12-09-drop-old-sending.sql. Tested in migrations/runs.test.ts.

SET LOCAL lock_timeout = '30s';
LOCK TABLE run_at, sent, old_next_run, old_attempts, old_credit_spends IN ACCESS EXCLUSIVE MODE;

-- Every `sent` result with status sent came from an old spend, unless the new worker sent it. (Deleting a user deletes
-- both kinds alike.)
DO $$
BEGIN
    IF (SELECT count(*) FROM sent WHERE status = 'sent') <> (SELECT count(*) FROM old_credit_spends) THEN
        RAISE EXCEPTION 'messages were sent on the new tables: rolling back would lose their charges and history';
    END IF;
    -- A run the new worker may have on its way: it passes the worker's check up to RUN_LATE_MS (1 hour) late, then takes
    -- up to about 2 minutes to connect, fetch its image and send (30 s timeouts each), and only then is its result written.
    -- Dropped tables would lose that result and charge, and the old system would send the message again. 15 minutes of
    -- margin. With the new worker stopped first (docs/scheduling-cutover.md) nothing is on its way.
    IF EXISTS (
        SELECT 1 FROM run_at r
        WHERE r.at > clock_timestamp() - interval '75 minutes' AND r.at <= clock_timestamp() + interval '2 minutes'
          AND NOT EXISTS (SELECT 1 FROM sent s WHERE s.run_at_id = r.run_at_id)
    ) THEN
        RAISE EXCEPTION 'a run without a result is due: the new worker may be sending it (docs/scheduling-cutover.md, "Rollback")';
    END IF;
END $$;

-- A schedule run the new system recorded as failed or missed: an old failed attempt at its time, so the old planner
-- (which plans after a schedule's latest attempt) does not plan that occurrence again. A failure may come after WhatsApp
-- got the message (rejected, no answer), which must not be sent again.
INSERT INTO old_attempts (user_id, schedule_id, scheduled_for, status, body, error, created_at)
SELECT r.user_id, r.schedule_id, r.at, 'failed', coalesce(r.body, ''), coalesce(s.error, s.status), s.created_at
FROM run_at r
JOIN sent s ON s.run_at_id = r.run_at_id
WHERE r.schedule_id IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM old_attempts a WHERE a.schedule_id = r.schedule_id AND a.scheduled_for = r.at);

-- An old next_run row whose run the new system finished, or of a schedule paused since: not to be sent.
DELETE FROM old_next_run n
USING run_at r, sent s
WHERE s.run_at_id = r.run_at_id AND r.user_id = n.user_id AND r.at = n.run_at
  AND r.schedule_id IS NOT DISTINCT FROM n.schedule_id
  AND r.device_id IS NOT DISTINCT FROM n.device_id AND r.contact_id IS NOT DISTINCT FROM n.contact_id;
DELETE FROM old_next_run n
USING schedules s
WHERE s.user_id = n.user_id AND s.schedule_id = n.schedule_id AND NOT s.active;

DROP TABLE sent;
DROP TABLE run_at;
ALTER TABLE old_next_run RENAME TO next_run;
ALTER TABLE old_attempts RENAME TO attempts;
ALTER TABLE old_credit_spends RENAME TO credit_spends;
