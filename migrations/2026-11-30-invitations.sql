-- Waitlisted users are invited by email and activate themselves (job/invite.ts). `invited_at` set = invited (or being
-- invited, until `invite_sent`); a missed spot clears it. Apply BEFORE deploying.
ALTER TABLE users
    ADD COLUMN IF NOT EXISTS invited_at  timestamptz,
    ADD COLUMN IF NOT EXISTS invite_sent boolean NOT NULL DEFAULT false;
