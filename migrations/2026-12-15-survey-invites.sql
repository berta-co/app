-- Survey invitation emails (job/surveys.ts). Apply BEFORE deploying.
ALTER TABLE surveys ADD COLUMN IF NOT EXISTS invite_audience text CHECK (invite_audience IN ('never_paired'));
ALTER TABLE surveys ADD COLUMN IF NOT EXISTS invite_delay_days int NOT NULL DEFAULT 3 CHECK (invite_delay_days >= 0);

CREATE TABLE IF NOT EXISTS survey_invites (
    survey_id   int         NOT NULL REFERENCES surveys ON DELETE CASCADE,
    user_id     int         NOT NULL REFERENCES users ON DELETE CASCADE,
    tries       int         NOT NULL DEFAULT 1,
    claimed_at  timestamptz NOT NULL DEFAULT now(),
    sent_at     timestamptz,
    email_id    text,
    PRIMARY KEY (survey_id, user_id)
);
CREATE INDEX IF NOT EXISTS survey_invites_user_idx ON survey_invites (user_id, sent_at);
