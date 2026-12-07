-- Whether the user's time zone was set (chosen, or detected from the browser). While false, the dashboard saves the
-- browser's zone on a visit. Existing non-UTC zones were chosen. Apply before deploying.
ALTER TABLE users ADD COLUMN IF NOT EXISTS timezone_set boolean NOT NULL DEFAULT false;
UPDATE users SET timezone_set = true WHERE timezone <> 'UTC';
