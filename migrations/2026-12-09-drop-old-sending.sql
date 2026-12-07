-- Drops what the previous sending system left behind: the tables migrations/2026-12-02-runs.sql renamed to old_* and the
-- two columns of schedules only the previous release read. The owner applies it about a week after the cutover
-- (docs/scheduling-cutover.md), with `bun migrations/apply.ts` (one transaction). After it the rollback is not possible:
-- the old rows are gone for good. Tested in migrations/runs.test.ts.

-- Dropping the foreign keys locks schedules, devices, contacts, templates and users for a moment: rather than hold up
-- every request behind a long transaction, fail and try again.
SET LOCAL lock_timeout = '10s';

DROP TABLE old_next_run, old_attempts, old_credit_spends;
ALTER TABLE schedules DROP COLUMN pause_error, DROP COLUMN credits_paused;
