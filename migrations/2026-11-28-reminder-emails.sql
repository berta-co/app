-- Onboarding reminder emails (job/reminders.ts) and the user's language. Apply BEFORE deploying: the old code ignores
-- the new columns (they all have defaults).
ALTER TABLE users ADD COLUMN lang text NOT NULL DEFAULT 'en' CHECK (lang IN ('en', 'he'));
ALTER TABLE users ADD COLUMN email_opt_out_at timestamptz;
-- The welcome template was created in the signup language (the oldest template that is left otherwise); the next
-- dashboard visit stores the real one.
UPDATE users u SET lang = t.lang
FROM (SELECT DISTINCT ON (user_id) user_id, lang FROM templates ORDER BY user_id, template_id) t
WHERE t.user_id = u.user_id;

-- When each onboarding step happened. What already exists is dated 1970, so nobody is reminded about the past.
ALTER TABLE devices ADD COLUMN paired_at timestamptz;
UPDATE devices SET paired_at = to_timestamp(0) WHERE paired;
ALTER TABLE contacts ADD COLUMN created_at timestamptz NOT NULL DEFAULT to_timestamp(0);
ALTER TABLE contacts ALTER COLUMN created_at SET DEFAULT now();
ALTER TABLE schedules ADD COLUMN created_at timestamptz NOT NULL DEFAULT to_timestamp(0);
ALTER TABLE schedules ALTER COLUMN created_at SET DEFAULT now();

CREATE TABLE emails (
    user_id     int         NOT NULL REFERENCES users ON DELETE CASCADE,
    type        smallint    NOT NULL,
    tries       int         NOT NULL DEFAULT 1,
    claimed_at  timestamptz NOT NULL DEFAULT now(),
    sent_at     timestamptz,
    PRIMARY KEY (user_id, type)
);
