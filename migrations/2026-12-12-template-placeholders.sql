-- Templates can only be saved with {{first_name}} and {{full_name}}: rename the old placeholders in the stored ones.
-- Apply AFTER deploying the code that renders {{full_name}}. Safe to run again.
-- {{name}} is {{full_name}}; "first last" is the full name; the welcome template's sentence names the new pair.
-- {{last_name}} anywhere else has no replacement and is left (it is still filled when sending, but the template cannot be
-- saved again with it). List what is left to fix by hand:
--   SELECT template_id, user_id, body FROM templates WHERE body LIKE '%{{last\_name}}%';
UPDATE templates
SET body = replace(replace(replace(replace(replace(body,
        '{{first_name}} {{last_name}}', '{{full_name}}'),
        '{{first_name}} and {{last_name}} are filled in', '{{first_name}} and {{full_name}} are filled in'),
        '{{first_name}} ו-{{last_name}} מתמלאים', '{{first_name}} ו-{{full_name}} מתמלאים'),
        '{{first_name}} y {{last_name}} se completan', '{{first_name}} y {{full_name}} se completan'),
        '{{name}}', '{{full_name}}')
WHERE body LIKE '%{{name}}%' OR body LIKE '%{{last\_name}}%';
