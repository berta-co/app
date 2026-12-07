-- The `daily_messages` limit (messages per 24 hours) can be bought and adjusted. Apply before deploying.
ALTER TABLE limit_purchases DROP CONSTRAINT IF EXISTS limit_purchases_resource_check;
ALTER TABLE limit_purchases ADD CONSTRAINT limit_purchases_resource_check CHECK (resource IN ('contacts', 'templates', 'schedules', 'devices', 'daily_messages'));
ALTER TABLE limit_adjustments DROP CONSTRAINT IF EXISTS limit_adjustments_resource_check;
ALTER TABLE limit_adjustments ADD CONSTRAINT limit_adjustments_resource_check CHECK (resource IN ('contacts', 'templates', 'schedules', 'devices', 'daily_messages'));
