-- Per-user quota changes made in the admin panel: added to the free base and the purchases (may be negative). Apply BEFORE deploying.
CREATE TABLE limit_adjustments (
    user_id     int         NOT NULL REFERENCES users ON DELETE CASCADE,
    resource    text        NOT NULL CHECK (resource IN ('contacts', 'templates', 'schedules', 'devices')),
    amount      int         NOT NULL CHECK (amount <> 0),
    updated_at  timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, resource)
);
