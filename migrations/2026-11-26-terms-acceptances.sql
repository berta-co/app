-- Who accepted which version of the terms of service (src/terms.tsx). Apply before deploying.
CREATE TABLE IF NOT EXISTS terms_acceptances (
    user_id      int         NOT NULL REFERENCES users ON DELETE CASCADE,
    version      text        NOT NULL,
    accepted_at  timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, version)
);
