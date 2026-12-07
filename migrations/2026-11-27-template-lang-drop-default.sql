-- Apply after the template language code is deployed (see 2026-11-27-template-lang.sql): removes the temporary default, matching db.sql.
ALTER TABLE templates ALTER COLUMN lang DROP DEFAULT;
