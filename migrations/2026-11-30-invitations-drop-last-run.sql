-- The activation job is gone. Apply AFTER deploying the release with job/invite.ts.
ALTER TABLE waitlist DROP COLUMN IF EXISTS last_run_at;
