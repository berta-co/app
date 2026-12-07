-- Worker-queue send flow: next_run keeps the original occurrence and a retry counter.
ALTER TABLE next_run ADD COLUMN tries int NOT NULL DEFAULT 0;
ALTER TABLE next_run ADD COLUMN scheduled_for timestamptz;
UPDATE next_run SET scheduled_for = run_at;
ALTER TABLE next_run ALTER COLUMN scheduled_for SET NOT NULL;
