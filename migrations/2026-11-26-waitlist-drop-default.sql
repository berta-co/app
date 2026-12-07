-- Apply after the waitlist code is deployed (see 2026-11-26-waitlist.sql): removes the temporary default, matching db.sql.
ALTER TABLE users ALTER COLUMN activated_at DROP DEFAULT;
