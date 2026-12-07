-- Spanish. Apply BEFORE deploying: the new code writes 'es' to both columns. The old code keeps working.
BEGIN;
ALTER TABLE users DROP CONSTRAINT users_lang_check, ADD CONSTRAINT users_lang_check CHECK (lang IN ('en', 'he', 'es'));
ALTER TABLE templates DROP CONSTRAINT templates_lang_check, ADD CONSTRAINT templates_lang_check CHECK (lang IN ('en', 'he', 'es'));
COMMIT;
