-- Credit spend ledger: one row per sent message. Unlike attempts it has no FK to schedules/contacts, so deleting those
-- cannot refund credits. attempt_id is informational (no FK) and makes the backfill re-runnable.
CREATE TABLE credit_spends (
    spend_id    bigint      GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id     int         NOT NULL REFERENCES users ON DELETE CASCADE,
    attempt_id  bigint      UNIQUE,
    created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX credit_spends_user_idx ON credit_spends (user_id);

INSERT INTO credit_spends (user_id, attempt_id, created_at)
SELECT user_id, attempt_id, coalesce(sent_at, created_at) FROM attempts WHERE status = 'sent'
ON CONFLICT (attempt_id) DO NOTHING;
