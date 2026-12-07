-- Read-only checks before migrations/2026-12-02-runs.sql (docs/scheduling-cutover.md, "Pre-checks"). Changes nothing:
-- run it in a read-only session. Each query names its check; the runbook says what to expect.

-- 1. Rows due before the release is up (expect 0). The migration itself refuses rows due within 2 minutes or overdue
--    by less than 24 hours: the old worker may be sending them.
SELECT 'due_within_1h' AS check, count(*) AS n, min(run_at) AS first FROM next_run WHERE run_at < now() + interval '1 hour';

-- 2. Overdue by more than 24 hours (expect 0): the old send job records these as missed; the migration does too.
SELECT 'overdue_24h' AS check, count(*) AS n FROM next_run WHERE run_at <= now() - interval '24 hours';

-- 3. Sent attempts without a spend (expect 0; the migration refuses them).
SELECT 'sent_without_spend' AS check, count(*) AS n
FROM attempts a WHERE a.status = 'sent' AND NOT EXISTS (SELECT 1 FROM credit_spends c WHERE c.attempt_id = a.attempt_id);

-- 4. Spends of a failed attempt or of another user (expect 0; the migration refuses them).
SELECT 'spend_mismatch' AS check, count(*) AS n
FROM credit_spends c JOIN attempts a ON a.attempt_id = c.attempt_id WHERE a.status <> 'sent' OR a.user_id <> c.user_id;

-- 5. A retry moved to the exact time of another occurrence of its schedule (expect 0; it would break UNIQUE (schedule_id, at)).
SELECT 'run_time_collision' AS check, count(*) AS n
FROM next_run n WHERE EXISTS (SELECT 1 FROM attempts a WHERE a.schedule_id = n.schedule_id AND a.scheduled_for = n.run_at AND a.scheduled_for <> n.scheduled_for);

-- 6. Ids fit run_at_id, an int (expect max_attempt_id well below 2147483647).
SELECT 'max_attempt_id' AS check, max(attempt_id) AS n FROM attempts;

-- 7. What the migration will write, to compare with the counts afterwards.
SELECT 'credits_used' AS check, count(*) AS n FROM credit_spends;
SELECT 'spends_without_attempt' AS check, count(*) AS n
FROM credit_spends c WHERE NOT EXISTS (SELECT 1 FROM attempts a WHERE a.attempt_id = c.attempt_id);
SELECT 'pending_runs' AS check, count(*) AS n
FROM next_run n LEFT JOIN schedules s ON s.user_id = n.user_id AND s.schedule_id = n.schedule_id
WHERE (n.schedule_id IS NULL OR s.active)
  AND NOT EXISTS (SELECT 1 FROM attempts a WHERE a.status = 'sent' AND a.user_id = n.user_id AND a.scheduled_for = n.scheduled_for
                  AND a.schedule_id IS NOT DISTINCT FROM n.schedule_id
                  AND a.device_id IS NOT DISTINCT FROM n.device_id AND a.contact_id IS NOT DISTINCT FROM n.contact_id);

-- 8. Rows dropped (expect 0): of a paused schedule, or of an occurrence already sent.
SELECT 'next_run_dropped' AS check, (SELECT count(*) FROM next_run) - (
    SELECT count(*) FROM next_run n LEFT JOIN schedules s ON s.user_id = n.user_id AND s.schedule_id = n.schedule_id
    WHERE (n.schedule_id IS NULL OR s.active)
      AND NOT EXISTS (SELECT 1 FROM attempts a WHERE a.status = 'sent' AND a.user_id = n.user_id AND a.scheduled_for = n.scheduled_for
                      AND a.schedule_id IS NOT DISTINCT FROM n.schedule_id
                      AND a.device_id IS NOT DISTINCT FROM n.device_id AND a.contact_id IS NOT DISTINCT FROM n.contact_id)) AS n;

-- 9. Schedules paused for lack of credits: the new release no longer resumes them when credits are bought; their owners
--    resume them. And those paused by a failed send, which stay paused.
SELECT 'credits_paused' AS check, count(*) AS n, count(DISTINCT user_id) AS users FROM schedules WHERE credits_paused AND NOT active;
SELECT 'pause_error' AS check, count(*) AS n FROM schedules WHERE pause_error IS NOT NULL AND NOT active;

-- 10. Active schedules the old planner has not planned (expect 0 right after a send job): not completed, not covered by
--     a removal, and without a next_run row. The new planner plans them from now on its first run; an occurrence the old
--     one would still have sent late (up to 24 hours) is not sent.
SELECT 'unplanned_active' AS check, count(*) AS n
FROM schedules s
WHERE s.active AND NOT s.completed
  AND NOT EXISTS (SELECT 1 FROM next_run n WHERE n.schedule_id = s.schedule_id)
  AND NOT EXISTS (
      SELECT 1 FROM contacts rc
      JOIN devices rd ON rd.user_id = s.user_id AND rd.device_id = s.device_id
      JOIN removals r ON r.phone = rc.phone AND (r.user_id = s.user_id OR r.sender_phone = rd.phone_number)
      WHERE rc.user_id = s.user_id AND rc.contact_id = s.contact_id);

-- 11. Transactions open for over a minute (expect none): the migration's lock would wait for them, and every request
--     behind it (lock_timeout 30 s).
SELECT 'long_transactions' AS check, count(*) AS n FROM pg_stat_activity WHERE xact_start < now() - interval '1 minute' AND pid <> pg_backend_pid();
