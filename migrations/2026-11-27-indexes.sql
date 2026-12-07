-- Indexes for per-user reads (history, analytics, credits) and for cascading deletes into attempts.
-- Safe to apply before or after deploying. Writes to these tables wait while it runs.
CREATE INDEX IF NOT EXISTS attempts_user_created_idx ON attempts (user_id, created_at DESC, attempt_id DESC);
CREATE INDEX IF NOT EXISTS attempts_contact_idx ON attempts (user_id, contact_id) WHERE contact_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS attempts_device_idx ON attempts (user_id, device_id) WHERE device_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS attempts_template_idx ON attempts (user_id, template_id) WHERE template_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS next_run_user_idx ON next_run (user_id, scheduled_for);
CREATE INDEX IF NOT EXISTS credit_spends_user_created_idx ON credit_spends (user_id, created_at);
DROP INDEX IF EXISTS credit_spends_user_idx; -- covered by the index above
