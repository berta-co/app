-- The admin funnel (src/funnel.ts): visits, account sources and email clicks. Additive: safe under the old code.
ALTER TABLE users ADD COLUMN source smallint;

-- ---------------------------------------------------------------------------
-- The admin funnel (src/funnel.ts). visits: one row per visitor per UTC day, without a cookie: `visitor` is a hash of
--   that day's salt, the IP address and the browser type; salts are deleted after two days, so a row cannot be traced back.
--   email_sends: one row per email sent to a user; `token` is the `em` parameter of its links.
-- ---------------------------------------------------------------------------
CREATE TABLE visit_salts (
    day   date PRIMARY KEY,
    salt  text NOT NULL
);

CREATE TABLE visits (
    day      date     NOT NULL,
    visitor  text     NOT NULL,
    source   smallint NOT NULL,                  -- Source in src/funnel.ts, of the day's first visit
    signin   boolean  NOT NULL DEFAULT false,    -- clicked sign in that day
    PRIMARY KEY (day, visitor)
);

CREATE TABLE email_sends (
    token       uuid        PRIMARY KEY,
    user_id     int         NOT NULL REFERENCES users ON DELETE CASCADE,
    kind        smallint    NOT NULL,            -- app-level enum EmailKind in src/funnel.ts
    sent_at     timestamptz NOT NULL DEFAULT now(),
    clicked_at  timestamptz                      -- first click on a link in it
);
CREATE INDEX email_sends_user_idx ON email_sends (user_id);
CREATE INDEX email_sends_sent_idx ON email_sends (sent_at);
