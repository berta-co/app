-- Refer a friend (src/referrals.ts). Apply BEFORE deploying.
CREATE TABLE IF NOT EXISTS referrals (
    user_id     int         NOT NULL REFERENCES users ON DELETE CASCADE,
    referred_id int         PRIMARY KEY REFERENCES users (user_id) ON DELETE CASCADE,
    created_at  timestamptz NOT NULL DEFAULT now(),
    rewarded_at timestamptz,
    CHECK (user_id <> referred_id)
);
CREATE INDEX IF NOT EXISTS referrals_user_idx ON referrals (user_id, created_at DESC);
