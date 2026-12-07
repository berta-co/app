-- A limit add-on for devices (2 included, +1 per payment). Apply before deploying.
ALTER TABLE limit_purchases DROP CONSTRAINT IF EXISTS limit_purchases_resource_check;
ALTER TABLE limit_purchases ADD CONSTRAINT limit_purchases_resource_check CHECK (resource IN ('contacts', 'templates', 'schedules', 'devices'));
