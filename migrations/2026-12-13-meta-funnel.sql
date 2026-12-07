-- Meta funnel events (docs/facebook-ads.md). Apply before deploying the code that uses it.

-- When the user made a template. NULL: the welcome template, and the templates older than this column.
ALTER TABLE templates ADD COLUMN created_at timestamptz;
ALTER TABLE templates ALTER COLUMN created_at SET DEFAULT now();

CREATE TABLE meta_users (
    user_id    int         PRIMARY KEY REFERENCES users ON DELETE CASCADE,
    fbc        text,
    user_agent text        NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE meta_events (
    user_id    int         NOT NULL REFERENCES meta_users ON DELETE CASCADE,
    type       smallint    NOT NULL,
    tries      int         NOT NULL DEFAULT 1,
    claimed_at timestamptz NOT NULL DEFAULT now(),
    sent_at    timestamptz,
    PRIMARY KEY (user_id, type)
);
