-- WhatsApp groups (src/api.ts) and their limit. Apply BEFORE deploying.
CREATE TABLE IF NOT EXISTS groups (
    group_id    int         GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id     int         NOT NULL,
    device_id   int         NOT NULL,
    wa_id       text        NOT NULL CHECK (wa_id ~ '^[0-9-]+@g\.us$'),
    name        text        NOT NULL,
    icon        bytea,
    created_at  timestamptz NOT NULL DEFAULT now(),
    updated_at  timestamptz NOT NULL DEFAULT now(),
    UNIQUE (user_id, group_id),
    UNIQUE (user_id, device_id, wa_id),
    FOREIGN KEY (user_id, device_id) REFERENCES devices (user_id, device_id) ON DELETE CASCADE
);

ALTER TABLE limit_purchases DROP CONSTRAINT limit_purchases_resource_check,
    ADD CONSTRAINT limit_purchases_resource_check CHECK (resource IN ('contacts', 'groups', 'templates', 'schedules', 'devices', 'daily_messages'));
ALTER TABLE limit_adjustments DROP CONSTRAINT limit_adjustments_resource_check,
    ADD CONSTRAINT limit_adjustments_resource_check CHECK (resource IN ('contacts', 'groups', 'templates', 'schedules', 'devices', 'daily_messages'));
