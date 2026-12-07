-- contacts: split name into first_name + last_name; name stays as a generated full name.
ALTER TABLE contacts ADD COLUMN first_name text, ADD COLUMN last_name text NOT NULL DEFAULT '';
UPDATE contacts SET
    first_name = split_part(btrim(name), ' ', 1),
    last_name  = btrim(substr(btrim(name), length(split_part(btrim(name), ' ', 1)) + 1));
ALTER TABLE contacts ALTER COLUMN first_name SET NOT NULL;
ALTER TABLE contacts DROP COLUMN name;
ALTER TABLE contacts ADD COLUMN name text GENERATED ALWAYS AS (btrim(first_name || ' ' || last_name)) STORED;
