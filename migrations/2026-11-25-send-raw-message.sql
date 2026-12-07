-- send_message takes a literal message instead of a template: standalone next_run rows carry their own `body`
-- and no template; standalone attempts have device/contact only. Rows queued by the old shape are converted/dropped.
-- The old checks require a template on standalone rows: drop them before touching the data.
ALTER TABLE next_run DROP CONSTRAINT next_run_owner;
ALTER TABLE attempts DROP CONSTRAINT attempts_owner;
ALTER TABLE next_run ADD COLUMN body text;
UPDATE next_run n SET body = t.body FROM templates t
    WHERE n.schedule_id IS NULL AND t.user_id = n.user_id AND t.template_id = n.template_id;
UPDATE next_run SET template_id = NULL WHERE schedule_id IS NULL;
ALTER TABLE next_run ADD CONSTRAINT next_run_owner CHECK (
    (schedule_id IS NOT NULL AND device_id IS NULL AND contact_id IS NULL AND template_id IS NULL AND body IS NULL) OR
    (schedule_id IS NULL AND device_id IS NOT NULL AND contact_id IS NOT NULL AND template_id IS NULL AND body IS NOT NULL)
);
UPDATE attempts SET template_id = NULL WHERE schedule_id IS NULL;
ALTER TABLE attempts ADD CONSTRAINT attempts_owner CHECK (
    (schedule_id IS NOT NULL AND device_id IS NULL AND contact_id IS NULL AND template_id IS NULL) OR
    (schedule_id IS NULL AND device_id IS NOT NULL AND contact_id IS NOT NULL AND template_id IS NULL)
);
