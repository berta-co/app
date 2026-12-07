-- Schedules for WhatsApp groups. Apply after 2026-12-10-groups.sql and before deploying the code that reads it.

-- group_schedules: as schedules, for an imported WhatsApp group. The device is the group's, so there is none here, and
--   there is no removal link (a removal is a person's, by phone number).
CREATE TABLE group_schedules (
    group_schedule_id int       GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id           int       NOT NULL,
    title             text      NOT NULL DEFAULT '',
    group_id          int       NOT NULL,
    template_id       int       NOT NULL,
    dtstart           timestamp NOT NULL,
    rrule             text      NOT NULL,
    completed         boolean   NOT NULL DEFAULT false,
    active            boolean   NOT NULL DEFAULT true,
    created_at        timestamptz NOT NULL DEFAULT now(),
    UNIQUE (user_id, group_schedule_id),
    FOREIGN KEY (user_id, group_id)    REFERENCES groups    (user_id, group_id)    ON DELETE CASCADE,
    FOREIGN KEY (user_id, template_id) REFERENCES templates (user_id, template_id) ON DELETE CASCADE
);
CREATE INDEX group_schedules_user_idx ON group_schedules (user_id);
CREATE INDEX group_schedules_group_idx ON group_schedules (group_id);

ALTER TABLE run_at
    ADD COLUMN group_schedule_id int,
    ADD UNIQUE (group_schedule_id, at),
    ADD FOREIGN KEY (user_id, group_schedule_id) REFERENCES group_schedules (user_id, group_schedule_id) ON DELETE CASCADE,
    DROP CONSTRAINT run_at_owner,
    ADD CONSTRAINT run_at_owner CHECK (
        (schedule_id IS NOT NULL AND group_schedule_id IS NULL AND device_id IS NULL AND contact_id IS NULL AND media IS NULL) OR
        (group_schedule_id IS NOT NULL AND schedule_id IS NULL AND device_id IS NULL AND contact_id IS NULL AND media IS NULL) OR
        (schedule_id IS NULL AND group_schedule_id IS NULL AND device_id IS NOT NULL AND contact_id IS NOT NULL AND body IS NOT NULL)
    );
