-- Send job: dedupe live attempts per occurrence, remember retryability, mark exhausted schedules.
ALTER TABLE attempts  ADD COLUMN retryable boolean NOT NULL DEFAULT false;
ALTER TABLE schedules ADD COLUMN completed boolean NOT NULL DEFAULT false;
CREATE UNIQUE INDEX attempts_one_live_per_occurrence ON attempts (schedule_id, scheduled_for) WHERE status <> 'failed';
