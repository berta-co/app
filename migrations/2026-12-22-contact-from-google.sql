-- Contacts imported from Google are hidden from AI assistants (src/assistant.ts). Apply before deploying.
ALTER TABLE contacts ADD COLUMN from_google boolean NOT NULL DEFAULT false;
-- Earlier imports are not marked: hide every contact of the accounts that allowed the import.
UPDATE contacts SET from_google = true WHERE user_id IN (SELECT user_id FROM google_tokens);
