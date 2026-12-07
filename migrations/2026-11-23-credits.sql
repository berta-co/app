-- Credits and lifetime tiers (docs/superpowers/specs/2026-11-23-credits-design.md). Additive: safe to apply before deploying.
-- balance = SUM(credit_packs.credits) - COUNT(attempts WHERE status = 'sent'); there is no per-pack remaining.

-- One row per Dodo payment we fulfilled; the primary key makes webhook retries idempotent.
CREATE TABLE payments (
    payment_id  text        PRIMARY KEY,             -- Dodo payment id
    user_id     int         NOT NULL REFERENCES users ON DELETE CASCADE,
    product_id  text        NOT NULL,
    credits     int,                                 -- set for credit packs
    tier        smallint,                            -- set for lifetime tier upgrades
    refunded    boolean     NOT NULL DEFAULT false,
    created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX payments_user_idx ON payments (user_id);

CREATE TABLE credit_packs (
    pack_id     int         GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id     int         NOT NULL REFERENCES users ON DELETE CASCADE,
    credits     int         NOT NULL,                -- negative for refunds
    source      text        NOT NULL CHECK (source IN ('free', 'purchase', 'gift', 'refund')),
    payment_id  text        REFERENCES payments ON DELETE SET NULL,
    note        text,
    created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX credit_packs_user_idx ON credit_packs (user_id);
CREATE UNIQUE INDEX credit_packs_one_free ON credit_packs (user_id) WHERE source = 'free';
CREATE UNIQUE INDEX credit_packs_one_per_payment ON credit_packs (payment_id, source) WHERE payment_id IS NOT NULL;

ALTER TABLE users
    ADD COLUMN tier smallint NOT NULL DEFAULT 0,
    ADD COLUMN low_credit_notified_at timestamptz;

-- Every existing account gets the 30 free credits.
INSERT INTO credit_packs (user_id, credits, source) SELECT user_id, 30, 'free' FROM users ON CONFLICT DO NOTHING;
