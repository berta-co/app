-- OAuth 2.1 for the MCP endpoint (replaces the private /mcp/<token> URL). Additive: safe to apply before deploying.
CREATE TABLE oauth_clients (
    client_id      text        PRIMARY KEY,
    client_name    text        NOT NULL,
    redirect_uris  text[]      NOT NULL,
    created_at     timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE oauth_codes (
    code_hash       text        PRIMARY KEY,           -- sha256 hex of the authorization code
    client_id       text        NOT NULL REFERENCES oauth_clients ON DELETE CASCADE,
    user_id         int         NOT NULL REFERENCES users ON DELETE CASCADE,
    redirect_uri    text        NOT NULL,
    code_challenge  text        NOT NULL,              -- PKCE S256
    expires_at      timestamptz NOT NULL
);

CREATE TABLE oauth_tokens (
    token_id            int         GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id             int         NOT NULL REFERENCES users ON DELETE CASCADE,
    client_id           text        NOT NULL REFERENCES oauth_clients ON DELETE CASCADE,
    access_hash         text        NOT NULL UNIQUE,   -- sha256 hex
    access_expires_at   timestamptz NOT NULL,
    refresh_hash        text        NOT NULL UNIQUE,
    refresh_expires_at  timestamptz NOT NULL,
    created_at          timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX oauth_tokens_user_idx ON oauth_tokens (user_id);
