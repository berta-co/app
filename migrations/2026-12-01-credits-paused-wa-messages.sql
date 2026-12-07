-- Schedules remember that the lack of credits paused them (new credits resume only those), and the worker keeps what it
-- sent for a while, to answer resend requests. Apply BEFORE deploying.
ALTER TABLE schedules
    ADD COLUMN IF NOT EXISTS credits_paused boolean NOT NULL DEFAULT false;

-- Users out of credits right now (OutOfCredits = 7, cleared when credits are added): their paused schedules come back with
-- new credits, as they would have.
UPDATE schedules s SET credits_paused = true
    WHERE NOT s.active AND s.pause_error IS NULL
      AND EXISTS (SELECT 1 FROM notifications n WHERE n.user_id = s.user_id AND n.type = 7);

CREATE TABLE IF NOT EXISTS wa_messages (
    device_id  int         NOT NULL REFERENCES devices ON DELETE CASCADE,
    message_id text        NOT NULL,
    message    bytea       NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (device_id, message_id)
);
CREATE INDEX IF NOT EXISTS wa_messages_created_idx ON wa_messages (created_at);
