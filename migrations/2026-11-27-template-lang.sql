-- Every template says which language it is written in (it picks the removal link's line). Existing rows: Hebrew when the
-- text has a Hebrew letter, otherwise English. The default is only for the old code, which still inserts without a language
-- until the new code is deployed: drop it afterwards with 2026-11-27-template-lang-drop-default.sql.
ALTER TABLE templates ADD COLUMN lang text NOT NULL DEFAULT 'en' CHECK (lang IN ('en', 'he'));
UPDATE templates SET lang = 'he' WHERE body ~ '[א-ת]';
