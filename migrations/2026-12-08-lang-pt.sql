-- Adds Portuguese ('pt'). Apply BEFORE deploying the code that writes it.
BEGIN;
ALTER TABLE users DROP CONSTRAINT users_lang_check, ADD CONSTRAINT users_lang_check CHECK (lang IN ('en', 'he', 'es', 'pt'));
ALTER TABLE templates DROP CONSTRAINT templates_lang_check, ADD CONSTRAINT templates_lang_check CHECK (lang IN ('en', 'he', 'es', 'pt'));
ALTER TABLE surveys DROP CONSTRAINT surveys_lang_check, ADD CONSTRAINT surveys_lang_check CHECK (lang IN ('en', 'he', 'es', 'pt'));
COMMIT;
