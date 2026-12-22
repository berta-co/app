-- berta.co schema (PostgreSQL 18)
-- Source of truth for the live schema; every change also ships as migrations/*.sql. Keep in sync with db.ts.
--
-- Conventions
--   * int identity keys where overflow is impossible within a year, bigint for high-volume tables.
--   * Every child row cascades on delete of its parent.
--   * Cross-table ownership is enforced with composite FKs (user_id, x_id), so a schedule can never
--     reference another user's device, contact or template.
--   * Timestamps are timestamptz, except schedules.dtstart which is a *local* time (see below).

-- ---------------------------------------------------------------------------
-- users: one row per Google account
-- ---------------------------------------------------------------------------
CREATE TABLE users (
    user_id     int         GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    email       text        NOT NULL UNIQUE,
    timezone    text        NOT NULL DEFAULT 'UTC',   -- IANA name; used to evaluate all of the user's RRULEs
    timezone_set boolean    NOT NULL DEFAULT false,   -- chosen or detected; while false the dashboard saves the browser's zone
    feedback_seen_at timestamptz NOT NULL DEFAULT now(), -- public feedback page last visited (drives the menu dot)
    created_at  timestamptz NOT NULL DEFAULT now(),
    activated_at timestamptz,                          -- NULL = waitlisted (src/waitlist.ts)
    invited_at   timestamptz,                          -- waitlist invitation (job/invite.ts): set = invited
    invite_sent  boolean     NOT NULL DEFAULT false,   -- false while a run is sending it
    lang        text        NOT NULL DEFAULT 'en' CHECK (lang IN ('en', 'he', 'es', 'pt')), -- of the last dashboard visit (signup at first); emails are written in it
    email_opt_out_at timestamptz,                      -- unsubscribed from promotional emails (src/unsubscribe.ts)
    source      smallint                              -- where the account first came from (Source in src/funnel.ts); NULL = unknown
);

-- ---------------------------------------------------------------------------
-- waitlist: one row. New accounts are activated while fewer users are active than max_active_users (src/waitlist.ts).
-- ---------------------------------------------------------------------------
CREATE TABLE waitlist (
    id               boolean     PRIMARY KEY DEFAULT true CHECK (id), -- one row
    max_active_users int         NOT NULL CHECK (max_active_users >= 0)
);
INSERT INTO waitlist (max_active_users) VALUES (10);

-- ---------------------------------------------------------------------------
-- meta_users: accounts whose funnel steps are reported to Meta (src/meta.ts, docs/facebook-ads.md): created outside
-- Europe without Global Privacy Control. The row goes when they later visit the dashboard from there or with it.
-- meta_events: one row per step (app-level enum MetaStep, job/meta.ts) claimed or sent by job/meta.ts.
-- ---------------------------------------------------------------------------
CREATE TABLE meta_users (
    user_id    int         PRIMARY KEY REFERENCES users ON DELETE CASCADE,
    fbc        text,                                  -- the ad click that brought the signup; NULL = reported with an email hash
    user_agent text        NOT NULL,                  -- the browser at signup (Meta requires one)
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

-- ---------------------------------------------------------------------------
-- terms_acceptances: the dashboard is closed to a user without a row for the current terms version (src/terms.tsx).
-- ---------------------------------------------------------------------------
CREATE TABLE terms_acceptances (
    user_id      int         NOT NULL REFERENCES users ON DELETE CASCADE,
    version      text        NOT NULL,                -- TERMS_VERSION
    accepted_at  timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, version)
);

-- ---------------------------------------------------------------------------
-- devices: a user's WhatsApp numbers. A device exists (named, unpaired) before it is paired.
--   paired   true once a QR scan succeeded; false for new devices and after WhatsApp logs the device out.
--            Connected/evicted runtime status lives in worker memory.
--   creds    NULL until the first pairing attempt starts.
-- ---------------------------------------------------------------------------
CREATE TABLE devices (
    device_id     int     GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id       int     NOT NULL REFERENCES users ON DELETE CASCADE,
    name          text    NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 32), -- DEVICE_NAME_MAX (src/limits.ts)
    phone_number  text,                               -- E.164; NULL until pairing completes
    paired        boolean NOT NULL DEFAULT false,
    creds         jsonb,                              -- Baileys AuthenticationCreds (BufferJSON-serialized)
    paired_at     timestamptz,                        -- first successful pairing; NULL = never
    UNIQUE (user_id, device_id),                      -- target for composite FKs
    UNIQUE (user_id, phone_number)
);

-- ---------------------------------------------------------------------------
-- signal: Baileys signal key store, one row per (device, key type, key id)
--   type   e.g. 'pre-key', 'session', 'sender-key', 'app-state-sync-key', ...
--   key_id e.g. '1234', '972501234567.0'
-- ---------------------------------------------------------------------------
CREATE TABLE signal (
    device_id  int   NOT NULL REFERENCES devices ON DELETE CASCADE,
    type       text  NOT NULL,
    key_id     text  NOT NULL,
    value      jsonb NOT NULL,                        -- BufferJSON-serialized
    PRIMARY KEY (device_id, type, key_id)
);

-- wa_messages: what the worker sent recently (a WhatsApp message protobuf), to answer a recipient's request to send one
-- again (worker/sent-messages.ts). Rows older than SENT_KEEP_MS (src/limits.ts) are deleted. Worker only, like signal.
CREATE TABLE wa_messages (
    device_id  int         NOT NULL REFERENCES devices ON DELETE CASCADE,
    message_id text        NOT NULL,
    message    bytea       NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (device_id, message_id)
);
CREATE INDEX wa_messages_created_idx ON wa_messages (created_at);

-- ---------------------------------------------------------------------------
-- contacts
-- ---------------------------------------------------------------------------
CREATE TABLE contacts (
    contact_id  int  GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id     int  NOT NULL REFERENCES users ON DELETE CASCADE,
    first_name  text NOT NULL,
    last_name   text NOT NULL DEFAULT '',
    name        text GENERATED ALWAYS AS (btrim(first_name || ' ' || last_name)) STORED,  -- full name
    phone       text NOT NULL,                        -- E.164
    gender      smallint,                         -- app-level enum (no DB check); NULL = unspecified
    created_at  timestamptz NOT NULL DEFAULT now(),
    from_google boolean NOT NULL DEFAULT false,       -- imported from Google: hidden from AI assistants (src/assistant.ts)
    UNIQUE (user_id, contact_id),
    UNIQUE (user_id, phone)
);

-- ---------------------------------------------------------------------------
-- groups: WhatsApp groups the user imported (src/api.ts). A group is reachable only from a number that is in it, so it
--   belongs to a device. wa_id is WhatsApp's id; name and icon (a small AVIF) are as of the last fetch.
-- ---------------------------------------------------------------------------
CREATE TABLE groups (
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

-- ---------------------------------------------------------------------------
-- templates: message text with placeholders (rendering is app logic)
-- ---------------------------------------------------------------------------
CREATE TABLE templates (
    template_id  int  GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id      int  NOT NULL REFERENCES users ON DELETE CASCADE,
    name         text NOT NULL,                       -- label shown in the UI
    body         text NOT NULL,
    lang         text NOT NULL CHECK (lang IN ('en', 'he', 'es', 'pt')), -- the language of the text, chosen by the author (never guessed)
    created_at   timestamptz DEFAULT now(),           -- NULL: the welcome template, and those older than the column
    UNIQUE (user_id, template_id)
);

-- ---------------------------------------------------------------------------
-- media: one image per template; the file lives in the DO Space as media/<media_id>.avif (media_id: random 10 chars [A-Za-z0-9])
-- ---------------------------------------------------------------------------
CREATE TABLE media (
    -- The object is <hash>.<type> in the Space; hash = first 16 Base62 characters of the SHA-256 of its bytes (src/media.ts).
    -- Rows with the same image (e.g. every welcome template) share one object.
    hash        text NOT NULL CHECK (hash ~ '^[0-9A-Za-z]{16}$'),
    type        text NOT NULL CHECK (type IN ('avif', 'jpg', 'png', 'webp')),
    user_id     int NOT NULL REFERENCES users ON DELETE CASCADE,
    template_id int NOT NULL,
    PRIMARY KEY (user_id, template_id),
    FOREIGN KEY (user_id, template_id) REFERENCES templates (user_id, template_id) ON DELETE CASCADE
);
CREATE INDEX media_hash_idx ON media (hash, type);

-- ---------------------------------------------------------------------------
-- schedules: replaces "cron". An iCalendar (RFC 5545) recurrence.
--   dtstart is local wall-clock time, interpreted in users.timezone, so "09:00 every Mar 3"
--   stays at 09:00 across DST changes.
--   rrule is the RRULE value, e.g. 'FREQ=YEARLY;BYMONTH=3;BYMONTHDAY=3'.
--   One-off message: 'FREQ=DAILY;COUNT=1'.
-- ---------------------------------------------------------------------------
CREATE TABLE schedules (
    schedule_id  int       GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id      int       NOT NULL,
    title        text      NOT NULL DEFAULT '',      -- user-chosen label
    device_id    int       NOT NULL,
    contact_id   int       NOT NULL,
    template_id  int       NOT NULL,
    dtstart      timestamp NOT NULL,
    rrule        text      NOT NULL,
    completed    boolean   NOT NULL DEFAULT false,   -- RRULE exhausted; the planner (src/planning.ts) skips it. Reset when dtstart/rrule change.
    active       boolean   NOT NULL DEFAULT true,    -- false = paused: the planner skips it and its pending runs are dropped. By the user, a removal link or the lack of credits; only the user resumes.
    removal_link boolean   NOT NULL DEFAULT false,   -- end its messages with the removal link (src/removals.ts)
    created_at   timestamptz NOT NULL DEFAULT now(),
    UNIQUE (user_id, schedule_id),
    FOREIGN KEY (user_id, device_id)   REFERENCES devices   (user_id, device_id)   ON DELETE CASCADE,
    FOREIGN KEY (user_id, contact_id)  REFERENCES contacts  (user_id, contact_id)  ON DELETE CASCADE,
    FOREIGN KEY (user_id, template_id) REFERENCES templates (user_id, template_id) ON DELETE CASCADE
);
CREATE INDEX schedules_user_idx ON schedules (user_id);
CREATE INDEX schedules_device_idx ON schedules (device_id);

-- ---------------------------------------------------------------------------
-- group_schedules: as schedules, for an imported WhatsApp group. The device is the group's, so there is none here, and
--   there is no removal link (a removal is a person's, by phone number).
CREATE TABLE group_schedules (
    group_schedule_id int       GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id           int       NOT NULL,
    title             text      NOT NULL DEFAULT '',
    group_id          int       NOT NULL,
    template_id       int       NOT NULL,
    dtstart           timestamp NOT NULL,
    rrule             text      NOT NULL,
    completed         boolean   NOT NULL DEFAULT false,
    active            boolean   NOT NULL DEFAULT true,
    created_at        timestamptz NOT NULL DEFAULT now(),
    UNIQUE (user_id, group_schedule_id),
    FOREIGN KEY (user_id, group_id)    REFERENCES groups    (user_id, group_id)    ON DELETE CASCADE,
    FOREIGN KEY (user_id, template_id) REFERENCES templates (user_id, template_id) ON DELETE CASCADE
);
CREATE INDEX group_schedules_user_idx ON group_schedules (user_id);
CREATE INDEX group_schedules_group_idx ON group_schedules (group_id);

-- ---------------------------------------------------------------------------
-- run_at / sent: the runs and their results (docs/scheduling.md).
--   run_at: one row per run, of a schedule, of a group schedule, or (neither) of a one-time message with its own device
--   and contact.
--   sent: the result of a run; a run without one is pending. run_at_id has no FK on purpose, and nothing but the user
--   cascades to it: the row outlives the run and the schedule, so deleting them never refunds credits. Credits used are
--   a user's rows with status 'sent'.
-- ---------------------------------------------------------------------------
CREATE TABLE run_at (
    run_at_id       int         GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id         int         NOT NULL,
    schedule_id     int,
    device_id       int,
    contact_id      int,
    at              timestamptz NOT NULL,
    recipient_name  text,                             -- name and phone (a group's: its WhatsApp id) as sent, NULL until the send
    recipient_phone text,
    body            text,                             -- the text as sent; of a one-time message, set when it is created
    media           text        CHECK (media ~ '^[0-9A-Za-z]{16}\.(avif|jpg|png|webp)$'), -- one-time message: its image, the object `<hash>.<type>`
    group_schedule_id int,
    UNIQUE (schedule_id, at),
    UNIQUE (group_schedule_id, at),
    FOREIGN KEY (user_id, schedule_id) REFERENCES schedules (user_id, schedule_id) ON DELETE CASCADE,
    FOREIGN KEY (user_id, group_schedule_id) REFERENCES group_schedules (user_id, group_schedule_id) ON DELETE CASCADE,
    FOREIGN KEY (user_id, device_id)   REFERENCES devices   (user_id, device_id)   ON DELETE CASCADE,
    FOREIGN KEY (user_id, contact_id)  REFERENCES contacts  (user_id, contact_id)  ON DELETE CASCADE,
    CONSTRAINT run_at_owner CHECK (
        (schedule_id IS NOT NULL AND group_schedule_id IS NULL AND device_id IS NULL AND contact_id IS NULL AND media IS NULL) OR
        (group_schedule_id IS NOT NULL AND schedule_id IS NULL AND device_id IS NULL AND contact_id IS NULL AND media IS NULL) OR
        (schedule_id IS NULL AND group_schedule_id IS NULL AND device_id IS NOT NULL AND contact_id IS NOT NULL AND body IS NOT NULL)
    )
);
CREATE INDEX run_at_at_idx ON run_at (at);
CREATE INDEX run_at_user_idx ON run_at (user_id, at);
CREATE INDEX run_at_contact_idx ON run_at (user_id, contact_id) WHERE contact_id IS NOT NULL;
CREATE INDEX run_at_device_idx ON run_at (user_id, device_id) WHERE device_id IS NOT NULL;
CREATE INDEX run_at_media_idx ON run_at (media) WHERE media IS NOT NULL;

CREATE TABLE sent (
    run_at_id   int         PRIMARY KEY,
    user_id     int         NOT NULL REFERENCES users ON DELETE CASCADE,
    status      text        NOT NULL CHECK (status IN ('sent', 'failed', 'missed')),
    error       text,
    created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX sent_user_idx ON sent (user_id, status, created_at);
CREATE INDEX sent_created_idx ON sent (created_at);

-- ---------------------------------------------------------------------------
-- OAuth 2.1 for the MCP endpoint (src/oauth.ts). Public clients only (PKCE S256), registered dynamically (RFC 7591).
--   Codes and tokens are stored as sha256 hashes; the plaintext only exists in the response to the client.
--   Refresh tokens rotate in place (the oauth_tokens row gets new hashes). Revoking an app = deleting its rows.
-- ---------------------------------------------------------------------------
CREATE TABLE oauth_clients (
    client_id      text        PRIMARY KEY,
    client_name    text        NOT NULL,
    redirect_uris  text[]      NOT NULL,
    created_at     timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE oauth_codes (
    code_hash       text        PRIMARY KEY,
    client_id       text        NOT NULL REFERENCES oauth_clients ON DELETE CASCADE,
    user_id         int         NOT NULL REFERENCES users ON DELETE CASCADE,
    redirect_uri    text        NOT NULL,
    code_challenge  text        NOT NULL,
    expires_at      timestamptz NOT NULL
);

CREATE TABLE oauth_tokens (
    token_id            int         GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id             int         NOT NULL REFERENCES users ON DELETE CASCADE,
    client_id           text        NOT NULL REFERENCES oauth_clients ON DELETE CASCADE,
    access_hash         text        NOT NULL UNIQUE,
    access_expires_at   timestamptz NOT NULL,
    refresh_hash        text        NOT NULL UNIQUE,
    refresh_expires_at  timestamptz NOT NULL,
    created_at          timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX oauth_tokens_user_idx ON oauth_tokens (user_id);

-- ---------------------------------------------------------------------------
-- Credits (src/credits.ts). One credit = one sent message.
--   balance = SUM(credit_packs.credits) - COUNT(sent WHERE status = 'sent'); packs are pure grants, there is no
--   per-pack remaining. A refund, or a fetch of WhatsApp groups, is a negative pack, so the balance may go below zero (a small overdraft is accepted).
--   payments: one row per fulfilled Dodo payment (PK = idempotency for webhook retries); a payment is either a
--   credit pack (a credit_packs row) or a lifetime limit add-on (a limit_purchases row).
-- ---------------------------------------------------------------------------
CREATE TABLE payments (
    payment_id  text        PRIMARY KEY,
    user_id     int         NOT NULL REFERENCES users ON DELETE CASCADE,
    product_id  text        NOT NULL,
    created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX payments_user_idx ON payments (user_id);

-- refunds: one row per refunded payment (PK = idempotency for webhook replays). The credits/limits are reversed by the
--   same transaction: a negative credit_packs row (source = refund) or the deleted limit_purchases row.
CREATE TABLE refunds (
    payment_id  text        PRIMARY KEY REFERENCES payments ON DELETE CASCADE,
    created_at  timestamptz NOT NULL DEFAULT now()
);

-- notifications: one row per email sent to a user (src/notifications.ts). `type` is an app-level enum (Notification).
-- Credit rows are deleted when credits are added and they no longer apply, so those emails can be sent again.
CREATE TABLE notifications (
    notification_id bigint      GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id         int         NOT NULL REFERENCES users ON DELETE CASCADE,
    type            smallint    NOT NULL,
    created_at      timestamptz NOT NULL DEFAULT now(),
    data            jsonb,                           -- the emails job/emails.ts sends: pending while sent_at is NULL
    sent_at         timestamptz,
    claimed_at      timestamptz,                     -- taken by a run of the job; expires
    tries           int         NOT NULL DEFAULT 0
);
CREATE INDEX notifications_pending_idx ON notifications (notification_id) WHERE data IS NOT NULL AND sent_at IS NULL;
CREATE INDEX notifications_user_type_idx ON notifications (user_id, type, created_at DESC);

-- onboarding_steps: the onboarding steps a user finished (src/onboarding.ts); `step` is an app-level enum (OnboardingStep).
-- Pairing is not a row for the gate: it is devices.paired. `Paired` is only a marker for the funnel.
CREATE TABLE onboarding_steps (
    user_id int         NOT NULL REFERENCES users ON DELETE CASCADE,
    step    smallint    NOT NULL,
    at      timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, step)
);

-- onboarding_answers: one row per onboarding question a user answered (src/onboarding-answers.ts), saved the moment it is answered,
-- not as a survey. `question` is the question id of the onboarding survey (surveys.onboarding) it was read from, `answer` a SurveyAnswer, `survey_id` the survey it was read from (no FK: surveys can be cleaned up).
CREATE TABLE onboarding_answers (
    user_id   int         NOT NULL REFERENCES users ON DELETE CASCADE,
    question  text        NOT NULL,
    survey_id int         NOT NULL,
    answer    jsonb       NOT NULL,
    at        timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, question)
);

-- emails: promotional emails (job/reminders.ts), at most one per user and `type` (app-level enum ReminderEmail).
-- A row is claimed before sending; sent_at stays NULL when the send failed, and it is retried up to REMINDER_TRIES.
CREATE TABLE emails (
    user_id     int         NOT NULL REFERENCES users ON DELETE CASCADE,
    type        smallint    NOT NULL,
    tries       int         NOT NULL DEFAULT 1,
    claimed_at  timestamptz NOT NULL DEFAULT now(),
    sent_at     timestamptz,
    PRIMARY KEY (user_id, type)
);

-- referrals: a friend a user referred through their link (src/referrals.ts). `user_id` is the referrer (the owner),
-- `referred_id` the new account, referred at most once. `rewarded_at` is set when the friend paired a first device, in the
-- same transaction that gives the referrer REFERRAL_CREDITS.
CREATE TABLE referrals (
    user_id     int         NOT NULL REFERENCES users ON DELETE CASCADE,
    referred_id int         PRIMARY KEY REFERENCES users (user_id) ON DELETE CASCADE,
    created_at  timestamptz NOT NULL DEFAULT now(),
    rewarded_at timestamptz,
    CHECK (user_id <> referred_id)
);
CREATE INDEX referrals_user_idx ON referrals (user_id, created_at DESC);

CREATE TABLE credit_packs (
    credit_pack_id int      GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id     int         NOT NULL REFERENCES users ON DELETE CASCADE,
    credits     int         NOT NULL,                -- negative for refunds
    source      smallint    NOT NULL,                -- app-level enum (CreditSource in db.ts): 0 free, 1 purchase, 2 gift, 3 refund, 4 groups fetch, 5 referral
    payment_id  text        REFERENCES payments ON DELETE SET NULL,
    note        text,
    created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX credit_packs_user_idx ON credit_packs (user_id);
CREATE UNIQUE INDEX credit_packs_one_free ON credit_packs (user_id) WHERE source = 0;
CREATE UNIQUE INDEX credit_packs_one_per_payment ON credit_packs (payment_id, source) WHERE payment_id IS NOT NULL;

-- ---------------------------------------------------------------------------
-- limit_purchases: lifetime add-ons, one row per one-time payment (+50 contacts / +5 groups / +5 templates / +50 schedules / +1 device /
--   +20 messages per 24 hours each, repeatable). A user's limit = the free base (src/limits.ts BASE) + SUM(amount) per resource. A refund deletes the row.
-- ---------------------------------------------------------------------------
CREATE TABLE limit_purchases (
    purchase_id  int         GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id      int         NOT NULL REFERENCES users ON DELETE CASCADE,
    resource     text        NOT NULL CHECK (resource IN ('contacts', 'groups', 'templates', 'schedules', 'devices', 'daily_messages')),
    amount       int         NOT NULL CHECK (amount > 0),
    payment_id   text        NOT NULL UNIQUE REFERENCES payments ON DELETE CASCADE,
    created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX limit_purchases_user_idx ON limit_purchases (user_id);

-- ---------------------------------------------------------------------------
-- limit_adjustments: quota changes made in the admin panel (src/admin.tsx), added to the free base and the purchases.
--   May be negative; no row = unchanged.
-- ---------------------------------------------------------------------------
CREATE TABLE limit_adjustments (
    user_id     int         NOT NULL REFERENCES users ON DELETE CASCADE,
    resource    text        NOT NULL CHECK (resource IN ('contacts', 'groups', 'templates', 'schedules', 'devices', 'daily_messages')),
    amount      int         NOT NULL CHECK (amount <> 0),
    updated_at  timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, resource)
);

-- ---------------------------------------------------------------------------
-- push_tokens: one FCM web token per browser; src/push.ts sends data-only messages so an open dashboard refreshes.
-- ---------------------------------------------------------------------------
CREATE TABLE push_tokens (
    token       text        PRIMARY KEY,
    user_id     int         NOT NULL REFERENCES users ON DELETE CASCADE,
    created_at  timestamptz NOT NULL DEFAULT now(),
    last_seen   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX push_tokens_user_idx ON push_tokens (user_id);

-- ---------------------------------------------------------------------------
-- feedback: public plain-text feedback (web page, API, MCP), at most FEEDBACK_PER_USER (src/limits.ts) per user at a time.
--   Never editable; the author can delete it. feedback_votes: one vote per user per item (own items allowed).
-- ---------------------------------------------------------------------------
CREATE TABLE feedback (
    feedback_id  int         GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id      int         NOT NULL REFERENCES users ON DELETE CASCADE,
    type         smallint    NOT NULL DEFAULT 3, -- app-level enum FeedbackType in db.ts: bug, feature, question, other
    body         text        NOT NULL CHECK (char_length(body) BETWEEN 1 AND 2000), -- FEEDBACK_MAX (src/limits.ts)
    created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX feedback_user_idx ON feedback (user_id);

CREATE TABLE feedback_votes (
    feedback_id  int         NOT NULL REFERENCES feedback ON DELETE CASCADE,
    user_id      int         NOT NULL REFERENCES users ON DELETE CASCADE,
    created_at   timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (feedback_id, user_id)
);
CREATE INDEX feedback_votes_user_idx ON feedback_votes (user_id);

-- ---------------------------------------------------------------------------
-- removals: recipients who confirmed a message's removal link (src/removals.ts). That user, and that sender number from
-- any account, never send to the number again. No cascade from users on purpose: the block outlives the account.
-- ---------------------------------------------------------------------------
CREATE TABLE removals (
    removal_id    int         GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id       int         REFERENCES users ON DELETE SET NULL,
    sender_phone  text,                               -- the WhatsApp number that sent the message
    phone         text        NOT NULL,               -- the recipient
    created_at    timestamptz NOT NULL DEFAULT now(),
    UNIQUE (user_id, sender_phone, phone)
);
CREATE INDEX removals_phone_idx ON removals (phone);

-- ---------------------------------------------------------------------------
-- blog_posts / blog_revisions: the blog (src/blog/), written by bun scripts/blog.ts. content is one whole version of a
--   post (src/blog/schema.ts); revisions are only added. published_revision NULL = not on the site. Not user data.
-- ---------------------------------------------------------------------------
CREATE TABLE blog_posts (
    slug               text        PRIMARY KEY CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
    published_revision int,
    created_at         timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE blog_revisions (
    revision_id  int         GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    slug         text        NOT NULL REFERENCES blog_posts ON DELETE CASCADE,
    content      jsonb       NOT NULL,
    created_at   timestamptz NOT NULL DEFAULT now(),
    UNIQUE (slug, revision_id)
);

-- The live revision is one of the post's own.
ALTER TABLE blog_posts ADD FOREIGN KEY (slug, published_revision) REFERENCES blog_revisions (slug, revision_id);

-- ---------------------------------------------------------------------------
-- surveys (src/surveys.ts): created by `bun scripts/survey.ts` from a JSON file, each in one language (`lang`, chosen by the
--   author). `questions` is an ordered list; once a survey has a response its questions are never edited (answers refer to
--   question and option ids). `credits` gift credits go to whoever answers (0 = none), `max_responses` NULL = no cap.
--   survey_responses: one per user and survey; the identity is kept on purpose (the admin sees who answered). `credits` is what was granted.
-- ---------------------------------------------------------------------------
CREATE TABLE surveys (
    survey_id     int         GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    title         text        NOT NULL,
    lang          text        NOT NULL CHECK (lang IN ('en', 'he', 'es', 'pt')),
    intro         text,
    questions     jsonb       NOT NULL,
    credits       int         NOT NULL DEFAULT 0 CHECK (credits >= 0),
    open          boolean     NOT NULL DEFAULT true,
    max_responses int         CHECK (max_responses > 0),
    created_at    timestamptz NOT NULL DEFAULT now(),
    invite_audience   text    CHECK (invite_audience IN ('never_paired')), -- who job/surveys.ts emails an invitation; NULL = nobody
    invite_delay_days int     NOT NULL DEFAULT 3 CHECK (invite_delay_days >= 0), -- days after activation
    onboarding    boolean     NOT NULL DEFAULT false -- the onboarding questionnaire of its language: the newest such survey is the one shown
);

CREATE TABLE survey_responses (
    survey_id   int         NOT NULL REFERENCES surveys ON DELETE CASCADE,
    user_id     int         NOT NULL REFERENCES users ON DELETE CASCADE,
    answers     jsonb       NOT NULL,
    credits     int         NOT NULL DEFAULT 0,
    created_at  timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (survey_id, user_id)
);
CREATE INDEX survey_responses_user_idx ON survey_responses (user_id);

-- survey_invites: the invitation email of a survey to a user (job/surveys.ts), at most one. A row is claimed before sending; sent_at stays NULL
--   when the send failed and it is retried up to REMINDER_TRIES. email_id is Resend's id, to look up what became of it (scripts/survey-email-stats.ts).
CREATE TABLE survey_invites (
    survey_id   int         NOT NULL REFERENCES surveys ON DELETE CASCADE,
    user_id     int         NOT NULL REFERENCES users ON DELETE CASCADE,
    tries       int         NOT NULL DEFAULT 1,
    claimed_at  timestamptz NOT NULL DEFAULT now(),
    sent_at     timestamptz,
    email_id    text,
    PRIMARY KEY (survey_id, user_id)
);
CREATE INDEX survey_invites_user_idx ON survey_invites (user_id, sent_at);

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

-- Daily email limits, set on /admin/emails (src/email-limits.ts).
CREATE TABLE email_limits (
    kind    smallint PRIMARY KEY, -- EmailKind in src/funnel.ts; 0 = all kinds together
    per_day int      CHECK (per_day >= 0) -- NULL = no limit
);

-- Google contacts import (src/google-token.ts): the encrypted refresh token of a user who allowed read-only access.
CREATE TABLE google_tokens (
    user_id       int         PRIMARY KEY REFERENCES users ON DELETE CASCADE,
    refresh_token text        NOT NULL,   -- AES-256-GCM, base64 (iv | tag | ciphertext)
    created_at    timestamptz NOT NULL DEFAULT now()
);
