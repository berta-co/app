-- user_id on every user-reachable table (DB-level scoping) + per-user MCP token.

ALTER TABLE users
    ADD COLUMN mcp_token text NOT NULL
        DEFAULT replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
ALTER TABLE users ADD CONSTRAINT users_mcp_token_key UNIQUE (mcp_token);

ALTER TABLE schedules ADD CONSTRAINT schedules_user_id_schedule_id_key UNIQUE (user_id, schedule_id);

ALTER TABLE birthdays ADD COLUMN user_id int;
UPDATE birthdays b SET user_id = c.user_id FROM contacts c WHERE c.contact_id = b.contact_id;
ALTER TABLE birthdays ALTER COLUMN user_id SET NOT NULL;
ALTER TABLE birthdays DROP CONSTRAINT birthdays_contact_id_fkey;
ALTER TABLE birthdays ADD CONSTRAINT birthdays_user_id_contact_id_fkey
    FOREIGN KEY (user_id, contact_id) REFERENCES contacts (user_id, contact_id) ON DELETE CASCADE;

ALTER TABLE next_run ADD COLUMN user_id int;
UPDATE next_run n SET user_id = s.user_id FROM schedules s WHERE s.schedule_id = n.schedule_id;
ALTER TABLE next_run ALTER COLUMN user_id SET NOT NULL;
ALTER TABLE next_run DROP CONSTRAINT next_run_schedule_id_fkey;
ALTER TABLE next_run ADD CONSTRAINT next_run_user_id_schedule_id_fkey
    FOREIGN KEY (user_id, schedule_id) REFERENCES schedules (user_id, schedule_id) ON DELETE CASCADE;

ALTER TABLE attempts ADD COLUMN user_id int;
UPDATE attempts a SET user_id = s.user_id FROM schedules s WHERE s.schedule_id = a.schedule_id;
ALTER TABLE attempts ALTER COLUMN user_id SET NOT NULL;
ALTER TABLE attempts DROP CONSTRAINT attempts_schedule_id_fkey;
ALTER TABLE attempts ADD CONSTRAINT attempts_user_id_schedule_id_fkey
    FOREIGN KEY (user_id, schedule_id) REFERENCES schedules (user_id, schedule_id) ON DELETE CASCADE;
