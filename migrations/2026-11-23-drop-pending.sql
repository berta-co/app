-- Attempts are written once, with their result: no 'pending' state.
UPDATE attempts SET status = 'failed', error = coalesce(error, 'abandoned') WHERE status = 'pending';
ALTER TABLE attempts DROP CONSTRAINT attempts_status_check;
ALTER TABLE attempts ADD CONSTRAINT attempts_status_check CHECK (status IN ('sent', 'failed'));
ALTER TABLE attempts ALTER COLUMN status DROP DEFAULT;
