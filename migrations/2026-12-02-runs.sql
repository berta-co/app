-- The new sending system (docs/scheduling.md): creates run_at (one row per run) and sent (its result), copies into them
-- what next_run, attempts and credit_spends hold, and renames those three to old_* (dropped by a later migration), so
-- old code fails instead of sending. Apply with `bun migrations/apply.ts`, which runs the whole file in one transaction:
-- any error rolls everything back. A second run fails at the LOCK TABLE (`relation "next_run" does not exist`). The
-- runbook is docs/scheduling-cutover.md; migrations/runs.test.ts tests this file on the old schema (migrations/test/old-schema.sql).
--
-- What the old rows can be (src/delivery.ts at git c56c09f): an attempt is one try of an occurrence (owner = the schedule,
-- or the device and contact of a one-time message; and scheduled_for), written with its result; at most one is sent per
-- schedule occurrence, and every sent one has its credit_spends row (checked below). A retryable failure keeps the
-- next_run row (run_at moved on, scheduled_for kept); anything final drops it. A spend without an attempt was sent while
-- its schedule, contact or device was deleted (attempt_id NULL), or its attempt was deleted with them since.

-- Waiting behind a long transaction would stop every request queued behind this lock: fail instead, and try again.
SET LOCAL lock_timeout = '30s';

-- 1. Nothing old may write meanwhile (deleting a schedule, contact or device cascades to these, so it waits too). Taken
-- before the CREATE TABLEs, whose foreign keys lock schedules, devices, contacts and users: an old recordSent holding a
-- row of next_run and waiting for one of those would otherwise deadlock with this.
LOCK TABLE next_run, attempts, credit_spends IN ACCESS EXCLUSIVE MODE;

-- The instant the checks and the split between pending and missed below use, the same for both: taken once the lock is
-- held (the transaction's now() could be from before a long wait for it).
CREATE TEMP TABLE migration_clock ON COMMIT DROP AS SELECT clock_timestamp() AS at;

CREATE TABLE run_at (
    run_at_id       int         GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id         int         NOT NULL,
    schedule_id     int,
    device_id       int,
    contact_id      int,
    at              timestamptz NOT NULL,
    recipient_name  text,
    recipient_phone text,
    body            text,
    media           text        CHECK (media ~ '^[0-9A-Za-z]{16}\.(avif|jpg|png|webp)$'),
    UNIQUE (schedule_id, at),
    FOREIGN KEY (user_id, schedule_id) REFERENCES schedules (user_id, schedule_id) ON DELETE CASCADE,
    FOREIGN KEY (user_id, device_id)   REFERENCES devices   (user_id, device_id)   ON DELETE CASCADE,
    FOREIGN KEY (user_id, contact_id)  REFERENCES contacts  (user_id, contact_id)  ON DELETE CASCADE,
    CONSTRAINT run_at_owner CHECK (
        (schedule_id IS NOT NULL AND device_id IS NULL AND contact_id IS NULL AND media IS NULL) OR
        (schedule_id IS NULL AND device_id IS NOT NULL AND contact_id IS NOT NULL AND body IS NOT NULL)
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

-- What the copy relies on. "Sent" below means an attempt with a spend, which is then the same as status = 'sent'.
DO $$
BEGIN
    -- The old worker sends a row once it is due (until it is 24 hours late) and records it after WhatsApp answers. A due
    -- row may be on its way right now: its result could no longer be written, and the new worker would send it again.
    -- So after this every row is either overdue by 24 hours or more (missed below) or due over 2 minutes ahead (pending).
    IF EXISTS (SELECT 1 FROM next_run, migration_clock c WHERE run_at > c.at - interval '24 hours' AND run_at <= c.at + interval '2 minutes') THEN
        RAISE EXCEPTION 'a next_run row is due: the old worker may be sending it; wait and run again (docs/scheduling-cutover.md)';
    END IF;
    IF EXISTS (SELECT 1 FROM attempts a WHERE a.status = 'sent' AND NOT EXISTS (SELECT 1 FROM credit_spends c WHERE c.attempt_id = a.attempt_id)) THEN
        RAISE EXCEPTION 'a sent attempt without a credit spend: see the pre-checks in docs/scheduling-cutover.md';
    END IF;
    IF EXISTS (SELECT 1 FROM credit_spends c JOIN attempts a ON a.attempt_id = c.attempt_id WHERE a.status <> 'sent' OR a.user_id <> c.user_id) THEN
        RAISE EXCEPTION 'a credit spend of a failed attempt or of another user: see the pre-checks in docs/scheduling-cutover.md';
    END IF;
END $$;

-- The next_run rows that become pending runs: not of an occurrence already sent (a re-planned row the old worker would
-- have dropped), not of a paused schedule (pausing drops the pending runs; the old code dropped such rows too).
CREATE TEMP TABLE migrating_next_run ON COMMIT DROP AS
SELECT n.*
FROM next_run n
LEFT JOIN schedules s ON s.user_id = n.user_id AND s.schedule_id = n.schedule_id
WHERE (n.schedule_id IS NULL OR s.active)
  AND NOT EXISTS (
      SELECT 1 FROM attempts a
      WHERE a.status = 'sent' AND a.user_id = n.user_id AND a.scheduled_for = n.scheduled_for
        AND a.schedule_id IS NOT DISTINCT FROM n.schedule_id
        AND a.device_id IS NOT DISTINCT FROM n.device_id AND a.contact_id IS NOT DISTINCT FROM n.contact_id
  );

-- 2a. Each spend with its attempt: a run with the attempt's id, at its occurrence, with the text as sent and the contact
-- as it is now, and its result `sent` at the time of the spend.
WITH runs AS (
    INSERT INTO run_at (run_at_id, user_id, schedule_id, device_id, contact_id, at, recipient_name, recipient_phone, body)
    OVERRIDING SYSTEM VALUE
    SELECT a.attempt_id::int, a.user_id, a.schedule_id, a.device_id, a.contact_id, a.scheduled_for, c.name, c.phone, a.body
    FROM credit_spends cs
    JOIN attempts a ON a.attempt_id = cs.attempt_id
    LEFT JOIN schedules s ON s.user_id = a.user_id AND s.schedule_id = a.schedule_id
    LEFT JOIN contacts c ON c.user_id = a.user_id AND c.contact_id = coalesce(s.contact_id, a.contact_id)
    RETURNING run_at_id
)
INSERT INTO sent (run_at_id, user_id, status, created_at)
SELECT runs.run_at_id, cs.user_id, 'sent', cs.created_at
FROM runs JOIN credit_spends cs ON cs.attempt_id = runs.run_at_id;

-- 3. Each occurrence that only failed and is not to be tried again (no next_run row left): one run with the id, text,
-- error and time of its latest try. It was not sent, so it has no recipient.
WITH latest AS (
    SELECT DISTINCT ON (a.user_id, a.schedule_id, a.device_id, a.contact_id, a.scheduled_for) a.*
    FROM attempts a
    WHERE NOT EXISTS (
            SELECT 1 FROM attempts b
            WHERE b.status = 'sent' AND b.user_id = a.user_id AND b.scheduled_for = a.scheduled_for
              AND b.schedule_id IS NOT DISTINCT FROM a.schedule_id
              AND b.device_id IS NOT DISTINCT FROM a.device_id AND b.contact_id IS NOT DISTINCT FROM a.contact_id)
      AND NOT EXISTS (
            SELECT 1 FROM migrating_next_run n
            WHERE n.user_id = a.user_id AND n.scheduled_for = a.scheduled_for
              AND n.schedule_id IS NOT DISTINCT FROM a.schedule_id
              AND n.device_id IS NOT DISTINCT FROM a.device_id AND n.contact_id IS NOT DISTINCT FROM a.contact_id)
    ORDER BY a.user_id, a.schedule_id, a.device_id, a.contact_id, a.scheduled_for, a.created_at DESC, a.attempt_id DESC
), runs AS (
    INSERT INTO run_at (run_at_id, user_id, schedule_id, device_id, contact_id, at, body)
    OVERRIDING SYSTEM VALUE
    SELECT attempt_id::int, user_id, schedule_id, device_id, contact_id, scheduled_for, body FROM latest
    RETURNING run_at_id
)
INSERT INTO sent (run_at_id, user_id, status, error, created_at)
SELECT latest.attempt_id::int, latest.user_id, 'failed', latest.error, latest.created_at
FROM latest JOIN runs ON runs.run_at_id = latest.attempt_id;

-- The ids above are attempt ids; every id from here on comes after all of them.
SELECT setval(pg_get_serial_sequence('run_at', 'run_at_id'), coalesce((SELECT max(attempt_id) FROM attempts), 0) + 1, false);

-- 2b. Each spend without its attempt: a result `sent` with no run (its message was deleted), at the time of the spend.
INSERT INTO sent (run_at_id, user_id, status, created_at)
SELECT nextval(pg_get_serial_sequence('run_at', 'run_at_id')), cs.user_id, 'sent', cs.created_at
FROM credit_spends cs
WHERE NOT EXISTS (SELECT 1 FROM attempts a WHERE a.attempt_id = cs.attempt_id)
ORDER BY cs.spend_id;

-- 4. Each next_run row still to send: a pending run at the time it was due (a retry's moved time); a one-time message
-- keeps its device, contact, text and image. One already over RUN_LATE_MS (1 hour, src/limits.ts) late would never be
-- sent: it is recorded as missed now, as the planner would. Measured from the same instant as the guard above, which left
-- nothing between 24 hours ago and 2 minutes ahead: each row is clearly on one side.
WITH runs AS (
    INSERT INTO run_at (user_id, schedule_id, device_id, contact_id, at, body, media)
    SELECT user_id, schedule_id, device_id, contact_id, run_at, body, media
    FROM migrating_next_run
    ORDER BY run_at, run_id
    RETURNING run_at_id, user_id, at
)
INSERT INTO sent (run_at_id, user_id, status, created_at)
SELECT run_at_id, user_id, 'missed', c.at FROM runs, migration_clock c WHERE runs.at < c.at - interval '1 hour';

-- 5. Credits used are now each user's `sent` results with status sent: the same count as their old spends.
DO $$
BEGIN
    IF EXISTS (
        SELECT 1
        FROM (SELECT user_id, count(*) AS n FROM credit_spends GROUP BY user_id) old
        FULL JOIN (SELECT user_id, count(*) AS n FROM sent WHERE status = 'sent' GROUP BY user_id) new USING (user_id)
        WHERE old.n IS DISTINCT FROM new.n
    ) THEN
        RAISE EXCEPTION 'credits used differ from the old credit_spends: nothing was migrated';
    END IF;
END $$;

-- 6. Old code now fails instead of sending.
ALTER TABLE next_run RENAME TO old_next_run;
ALTER TABLE attempts RENAME TO old_attempts;
ALTER TABLE credit_spends RENAME TO old_credit_spends;
