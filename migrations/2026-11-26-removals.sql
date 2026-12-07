-- The removal link (src/removals.ts): numbers that asked to stop receiving messages. Apply before deploying.
ALTER TABLE schedules ADD COLUMN IF NOT EXISTS removal_link boolean NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS removals (
    removal_id    int         GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id       int         REFERENCES users ON DELETE SET NULL,
    sender_phone  text,
    phone         text        NOT NULL,
    created_at    timestamptz NOT NULL DEFAULT now(),
    UNIQUE (user_id, sender_phone, phone)
);
CREATE INDEX IF NOT EXISTS removals_phone_idx ON removals (phone);
