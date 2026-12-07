-- Lifetime limit add-ons: +50 contacts / +5 templates / +50 schedules per one-time $9.90 payment, repeatable.
-- Replaces the (never released) users.tier bundles from 2026-11-23-credits.sql.
CREATE TABLE limit_purchases (
    purchase_id  int         GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id      int         NOT NULL REFERENCES users ON DELETE CASCADE,
    resource     text        NOT NULL CHECK (resource IN ('contacts', 'templates', 'schedules')),
    amount       int         NOT NULL CHECK (amount > 0),
    payment_id   text        NOT NULL UNIQUE REFERENCES payments ON DELETE CASCADE,
    created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX limit_purchases_user_idx ON limit_purchases (user_id);

ALTER TABLE users DROP COLUMN tier;
ALTER TABLE payments DROP COLUMN tier;
