-- schedules.active: false = paused because the owner ran out of credits (planner skips it; credits added resume it).
ALTER TABLE schedules ADD COLUMN active boolean NOT NULL DEFAULT true;
