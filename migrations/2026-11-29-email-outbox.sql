-- Event emails (device logged out, schedule paused, out of credits) are sent by job/emails.ts instead of the worker: a
-- row with `data` and no `sent_at` is waiting to be sent. Existing rows have no data, so none of them is ever sent again.
-- Apply BEFORE deploying.
ALTER TABLE notifications
    ADD COLUMN IF NOT EXISTS data       jsonb,
    ADD COLUMN IF NOT EXISTS sent_at    timestamptz,
    ADD COLUMN IF NOT EXISTS claimed_at timestamptz,
    ADD COLUMN IF NOT EXISTS tries      int NOT NULL DEFAULT 0;
CREATE INDEX IF NOT EXISTS notifications_pending_idx ON notifications (notification_id) WHERE data IS NOT NULL AND sent_at IS NULL;
