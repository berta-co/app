-- Test fixture for migrations/runs.test.ts: db.sql as it was before run_at and sent (git c56c09f), the schema that
-- migrations/2026-12-02-runs.sql is applied to. Do not update it with db.sql.
-- berta.co schema (PostgreSQL 18)
-- Source of truth for the live schema; every change also ships as migrations/*.sql. Keep in sync with db.ts.
--
-- Conventions
--   * int identity keys where overflow is impossible within a year, bigint for high-volume tables (attempts).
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
    lang        text        NOT NULL DEFAULT 'en' CHECK (lang IN ('en', 'he', 'es')), -- of the last dashboard visit (signup at first); emails are written in it
    email_opt_out_at timestamptz                       -- unsubscribed from promotional emails (src/unsubscribe.ts)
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
    UNIQUE (user_id, contact_id),
    UNIQUE (user_id, phone)
);

-- ---------------------------------------------------------------------------
-- templates: message text with placeholders (rendering is app logic)
-- ---------------------------------------------------------------------------
CREATE TABLE templates (
    template_id  int  GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id      int  NOT NULL REFERENCES users ON DELETE CASCADE,
    name         text NOT NULL,                       -- label shown in the UI
    body         text NOT NULL,
    lang         text NOT NULL CHECK (lang IN ('en', 'he', 'es')), -- the language of the text, chosen by the author (never guessed)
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
    completed    boolean   NOT NULL DEFAULT false,   -- RRULE exhausted; the planner (src/plan.ts) skips it. Reset when dtstart/rrule change.
    active       boolean   NOT NULL DEFAULT true,    -- false = paused: the planner skips it and its next_run is dropped. By the user, by a failed send (pause_error) or by the lack of credits (credits_paused).
    pause_error  text,                               -- set (with active = false) when a send failed for good; only the user resumes such a schedule
    credits_paused boolean NOT NULL DEFAULT false,   -- paused (active = false) by the lack of credits: new credits resume exactly these. Cleared when the user pauses or resumes it.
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
-- next_run: the single upcoming occurrence of each schedule (UTC instant).
--   Planner (src/plan.ts) inserts a row for every schedule without one. The sender job (job/send.ts) enqueues rows
--   due soon to the WA worker, which sends them and then records the attempt and deletes the row (or, on a
--   retryable failure, moves run_at forward and bumps tries). Also the "queued" list in the UI.
-- ---------------------------------------------------------------------------
CREATE TABLE next_run (
    run_id       int         GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id      int         NOT NULL,
    schedule_id  int         UNIQUE,                  -- NULL for a standalone one-time send (send-now API / MCP): then device/contact (and, on next_run, body) are set instead
    device_id    int,
    contact_id   int,
    template_id  int,
    body         text,                                -- standalone one-time send: the literal message (no template, no placeholders)
    media        text        CHECK (media ~ '^[0-9A-Za-z]{16}\.(avif|jpg|png|webp)$'), -- standalone one-time send: its image, the object `<hash>.<type>` (body is the caption)
    run_at       timestamptz NOT NULL,                -- when to send; moves forward on retries
    scheduled_for timestamptz NOT NULL,               -- the original occurrence (attempts.scheduled_for)
    tries        int         NOT NULL DEFAULT 0,      -- failed tries so far
    FOREIGN KEY (user_id, schedule_id) REFERENCES schedules (user_id, schedule_id) ON DELETE CASCADE,
    FOREIGN KEY (user_id, device_id)   REFERENCES devices   (user_id, device_id)   ON DELETE CASCADE,
    FOREIGN KEY (user_id, contact_id)  REFERENCES contacts  (user_id, contact_id)  ON DELETE CASCADE,
    FOREIGN KEY (user_id, template_id) REFERENCES templates (user_id, template_id) ON DELETE CASCADE,
    CONSTRAINT next_run_owner CHECK (
        (schedule_id IS NOT NULL AND device_id IS NULL AND contact_id IS NULL AND template_id IS NULL AND body IS NULL AND media IS NULL) OR
        (schedule_id IS NULL AND device_id IS NOT NULL AND contact_id IS NOT NULL AND template_id IS NULL AND body IS NOT NULL)
    )
);
CREATE INDEX next_run_run_at_idx ON next_run (run_at);
CREATE INDEX next_run_user_idx ON next_run (user_id, scheduled_for);

-- ---------------------------------------------------------------------------
-- attempts: replaces "messages". One row per try to send an occurrence.
--   Written once per try, with its result (sent | failed); what is still to be sent lives in next_run.
--   body is the rendered text actually sent (placeholders resolved), so history survives edits.
-- ---------------------------------------------------------------------------
CREATE TABLE attempts (
    attempt_id     bigint      GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id        int         NOT NULL,
    schedule_id    int,                               -- NULL for a standalone one-time send: then device/contact (and, on next_run, body) are set instead
    device_id      int,
    contact_id     int,
    template_id    int,
    scheduled_for  timestamptz NOT NULL,              -- the occurrence this attempt is for
    status         text        NOT NULL CHECK (status IN ('sent', 'failed')),
    body           text        NOT NULL,
    error          text,
    retryable      boolean     NOT NULL DEFAULT false,  -- failure the worker said may succeed on retry
    wa_message_id  text,
    sent_at        timestamptz,
    created_at     timestamptz NOT NULL DEFAULT now(),
    FOREIGN KEY (user_id, schedule_id) REFERENCES schedules (user_id, schedule_id) ON DELETE CASCADE,
    FOREIGN KEY (user_id, device_id)   REFERENCES devices   (user_id, device_id)   ON DELETE CASCADE,
    FOREIGN KEY (user_id, contact_id)  REFERENCES contacts  (user_id, contact_id)  ON DELETE CASCADE,
    FOREIGN KEY (user_id, template_id) REFERENCES templates (user_id, template_id) ON DELETE CASCADE,
    CONSTRAINT attempts_owner CHECK (
        (schedule_id IS NOT NULL AND device_id IS NULL AND contact_id IS NULL AND template_id IS NULL) OR
        (schedule_id IS NULL AND device_id IS NOT NULL AND contact_id IS NOT NULL AND template_id IS NULL)
    )
);
CREATE INDEX attempts_schedule_idx ON attempts (schedule_id, scheduled_for DESC);
-- At most one non-failed attempt per occurrence (blocks double sends; failed ones may be retried).
CREATE UNIQUE INDEX attempts_one_live_per_occurrence ON attempts (schedule_id, scheduled_for) WHERE status <> 'failed';
CREATE INDEX attempts_user_created_idx ON attempts (user_id, created_at DESC, attempt_id DESC);
-- For cascading deletes. By attempts_owner only one-time sends have device/contact (template is never set), so these stay small.
-- Without them every deleted contact, device or template scans the whole table.
CREATE INDEX attempts_contact_idx ON attempts (user_id, contact_id) WHERE contact_id IS NOT NULL;
CREATE INDEX attempts_device_idx ON attempts (user_id, device_id) WHERE device_id IS NOT NULL;
CREATE INDEX attempts_template_idx ON attempts (user_id, template_id) WHERE template_id IS NOT NULL;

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
--   balance = SUM(credit_packs.credits) - COUNT(attempts WHERE status = 'sent'); packs are pure grants, there is no
--   per-pack remaining. A refund is a negative pack, so the balance may go below zero (a small overdraft is accepted).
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

-- credit_spends: the spend ledger, one row per sent message (written by recordSent in src/delivery.ts together with the
-- sent attempt). No FK to schedules/contacts: deleting them must not refund credits. attempt_id has no FK on purpose.
CREATE TABLE credit_spends (
    spend_id    bigint      GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id     int         NOT NULL REFERENCES users ON DELETE CASCADE,
    attempt_id  bigint      UNIQUE,              -- NULL: what was sent had been deleted during the send
    created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX credit_spends_user_created_idx ON credit_spends (user_id, created_at);

-- notifications: one row per email sent to a user (src/notifications.ts). `type` is an app-level enum (Notification).
-- Low-credit / skipped rows are deleted when credits are added (re-arms the "once while low" rule).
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

CREATE TABLE credit_packs (
    credit_pack_id int      GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id     int         NOT NULL REFERENCES users ON DELETE CASCADE,
    credits     int         NOT NULL,                -- negative for refunds
    source      smallint    NOT NULL,                -- app-level enum (CreditSource in db.ts): 0 free, 1 purchase, 2 gift, 3 refund
    payment_id  text        REFERENCES payments ON DELETE SET NULL,
    note        text,
    created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX credit_packs_user_idx ON credit_packs (user_id);
CREATE UNIQUE INDEX credit_packs_one_free ON credit_packs (user_id) WHERE source = 0;
CREATE UNIQUE INDEX credit_packs_one_per_payment ON credit_packs (payment_id, source) WHERE payment_id IS NOT NULL;

-- ---------------------------------------------------------------------------
-- limit_purchases: lifetime add-ons, one row per one-time payment (+50 contacts / +5 templates / +50 schedules / +1 device /
--   +20 messages per 24 hours each, repeatable). A user's limit = the free base (src/limits.ts BASE) + SUM(amount) per resource. A refund deletes the row.
-- ---------------------------------------------------------------------------
CREATE TABLE limit_purchases (
    purchase_id  int         GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id      int         NOT NULL REFERENCES users ON DELETE CASCADE,
    resource     text        NOT NULL CHECK (resource IN ('contacts', 'templates', 'schedules', 'devices', 'daily_messages')),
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
    resource    text        NOT NULL CHECK (resource IN ('contacts', 'templates', 'schedules', 'devices', 'daily_messages')),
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
