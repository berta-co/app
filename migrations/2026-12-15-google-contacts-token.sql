-- Google contacts import (src/google-token.ts): the encrypted refresh token of a user who allowed read-only access to their
-- Google contacts. Apply BEFORE deploying.
CREATE TABLE IF NOT EXISTS google_tokens (
    user_id       int         PRIMARY KEY REFERENCES users ON DELETE CASCADE,
    refresh_token text        NOT NULL,   -- AES-256-GCM, base64 (iv | tag | ciphertext)
    created_at    timestamptz NOT NULL DEFAULT now()
);
