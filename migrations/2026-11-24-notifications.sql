-- One row per email notification sent to a user (src/notifications.ts; `type` is the app-level Notification enum).
-- Replaces users.low_credit_notified_at.
CREATE TABLE notifications (
    notification_id bigint      GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id         int         NOT NULL REFERENCES users ON DELETE CASCADE,
    type            smallint    NOT NULL,
    created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX notifications_user_type_idx ON notifications (user_id, type, created_at DESC);

-- 1 = low credits
INSERT INTO notifications (user_id, type, created_at)
SELECT user_id, 1, low_credit_notified_at FROM users WHERE low_credit_notified_at IS NOT NULL;

ALTER TABLE users DROP COLUMN low_credit_notified_at;
