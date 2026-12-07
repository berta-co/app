-- Why a schedule was paused after a failed send (NULL: not paused because of an error). Apply before deploying.
ALTER TABLE schedules ADD COLUMN IF NOT EXISTS pause_error text;
