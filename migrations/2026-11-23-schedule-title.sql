-- Schedules get a user-chosen title.
ALTER TABLE schedules ADD COLUMN title text NOT NULL DEFAULT '';
