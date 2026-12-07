-- One-time sends (send-now API / MCP send_message) no longer create a schedule row.
-- next_run and attempts can now belong to a schedule OR stand alone with their own device/contact/template.
-- Additive: code that only knows schedule rows keeps working (it never sees standalone rows).

-- next_run: surrogate key, schedule_id becomes optional (still unique when present).
ALTER TABLE next_run ADD COLUMN run_id int GENERATED ALWAYS AS IDENTITY;
ALTER TABLE next_run DROP CONSTRAINT next_run_pkey;
ALTER TABLE next_run ADD PRIMARY KEY (run_id);
ALTER TABLE next_run ALTER COLUMN schedule_id DROP NOT NULL;
ALTER TABLE next_run ADD CONSTRAINT next_run_schedule_id_key UNIQUE (schedule_id);
ALTER TABLE next_run ADD COLUMN device_id int, ADD COLUMN contact_id int, ADD COLUMN template_id int;
ALTER TABLE next_run ADD FOREIGN KEY (user_id, device_id)   REFERENCES devices   (user_id, device_id)   ON DELETE CASCADE;
ALTER TABLE next_run ADD FOREIGN KEY (user_id, contact_id)  REFERENCES contacts  (user_id, contact_id)  ON DELETE CASCADE;
ALTER TABLE next_run ADD FOREIGN KEY (user_id, template_id) REFERENCES templates (user_id, template_id) ON DELETE CASCADE;
ALTER TABLE next_run ADD CONSTRAINT next_run_owner CHECK (
    (schedule_id IS NOT NULL AND device_id IS NULL AND contact_id IS NULL AND template_id IS NULL) OR
    (schedule_id IS NULL AND device_id IS NOT NULL AND contact_id IS NOT NULL AND template_id IS NOT NULL)
);

-- attempts: same shape.
ALTER TABLE attempts ALTER COLUMN schedule_id DROP NOT NULL;
ALTER TABLE attempts ADD COLUMN device_id int, ADD COLUMN contact_id int, ADD COLUMN template_id int;
ALTER TABLE attempts ADD FOREIGN KEY (user_id, device_id)   REFERENCES devices   (user_id, device_id)   ON DELETE CASCADE;
ALTER TABLE attempts ADD FOREIGN KEY (user_id, contact_id)  REFERENCES contacts  (user_id, contact_id)  ON DELETE CASCADE;
ALTER TABLE attempts ADD FOREIGN KEY (user_id, template_id) REFERENCES templates (user_id, template_id) ON DELETE CASCADE;
ALTER TABLE attempts ADD CONSTRAINT attempts_owner CHECK (
    (schedule_id IS NOT NULL AND device_id IS NULL AND contact_id IS NULL AND template_id IS NULL) OR
    (schedule_id IS NULL AND device_id IS NOT NULL AND contact_id IS NOT NULL AND template_id IS NOT NULL)
);
