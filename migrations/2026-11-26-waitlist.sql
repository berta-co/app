-- Waitlist: users.activated_at (NULL = waitlisted) and the one-row limit table. Existing users are active and the limit
-- starts at their number + 10. Safe to run again: the whole change happens only while the table does not exist, so a
-- second run never activates users who are waiting. Apply before deploying.
-- The temporary DEFAULT keeps accounts the still-running old code creates before the deploy active (it does not know the
-- column). The new code always inserts NULL. After the deploy, apply 2026-11-26-waitlist-drop-default.sql.
DO $$
BEGIN
    IF to_regclass('waitlist') IS NULL THEN
        ALTER TABLE users ADD COLUMN activated_at timestamptz;
        UPDATE users SET activated_at = created_at;
        ALTER TABLE users ALTER COLUMN activated_at SET DEFAULT now();
        CREATE TABLE waitlist (
            id               boolean     PRIMARY KEY DEFAULT true CHECK (id),
            max_active_users int         NOT NULL CHECK (max_active_users >= 0),
            last_run_at      timestamptz
        );
        INSERT INTO waitlist (max_active_users) SELECT count(*) + 10 FROM users;
    END IF;
END $$;
