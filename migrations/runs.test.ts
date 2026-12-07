// migrations/2026-12-02-runs.sql, applied as migrations/apply.ts does (the whole file as one raw query in one
// transaction) to the old schema (migrations/test/old-schema.sql) in a schema of its own, rolled back after each test.
import { expect, test } from "bun:test"
import { sql, type Transaction } from "kysely"
import { db, type Database } from "../db"

const MIGRATION = await Bun.file(`${import.meta.dir}/2026-12-02-runs.sql`).text()
const OLD_SCHEMA = await Bun.file(`${import.meta.dir}/test/old-schema.sql`).text()

type Trx = Transaction<Database>
const rows = async <T = Record<string, unknown>>(trx: Trx, text: string) => (await sql.raw<T>(text).execute(trx)).rows
const migrate = (trx: Trx) => sql.raw(MIGRATION).execute(trx)

class Rollback extends Error {}

/** Runs `f` on the old schema, alone in the schema `mig`, and rolls everything back. */
async function onOldSchema(f: (trx: Trx) => Promise<void>) {
    try {
        await db.transaction().execute(async (trx) => {
            await sql.raw("create schema mig; set local search_path to mig").execute(trx)
            await sql.raw(OLD_SCHEMA).execute(trx)
            await f(trx)
            throw new Rollback()
        })
    } catch (e) {
        if (!(e instanceof Rollback)) throw e
    }
}

/** Runs `f` in a savepoint and returns its error, with everything it did undone. */
async function failure(trx: Trx, f: () => Promise<unknown>): Promise<Error | null> {
    await sql.raw("savepoint attempt").execute(trx)
    try {
        await f()
        return null
    } catch (e) {
        await sql.raw("rollback to savepoint attempt").execute(trx)
        return e as Error
    }
}

// Every state the old system's rows can be in (src/delivery.ts, src/plan.ts and src/api.ts at git c56c09f). now() is the
// start of the test's transaction, the same in the migration.
const SEED = `
INSERT INTO users (user_id, email) OVERRIDING SYSTEM VALUE VALUES (1, 'a@test'), (2, 'b@test');
INSERT INTO devices (device_id, user_id, name, phone_number, paired) OVERRIDING SYSTEM VALUE
    VALUES (1, 1, 'Phone', '972500000001', true), (2, 2, 'Phone', '972500000002', true);
INSERT INTO contacts (contact_id, user_id, first_name, last_name, phone) OVERRIDING SYSTEM VALUE
    VALUES (1, 1, 'Ann', 'Lee', '972511111111'), (2, 2, 'Bob', '', '972522222222');
INSERT INTO templates (template_id, user_id, name, body, lang) OVERRIDING SYSTEM VALUE
    VALUES (1, 1, 'T', 'Hi {{first_name}}', 'en'), (2, 2, 'T', 'Yo', 'en');
INSERT INTO schedules (schedule_id, user_id, device_id, contact_id, template_id, dtstart, rrule, active, credits_paused, pause_error)
OVERRIDING SYSTEM VALUE VALUES
    (1, 1, 1, 1, 1, '2026-01-01 09:00', 'FREQ=DAILY', true, false, null),   -- sent after two failed tries
    (2, 1, 1, 1, 1, '2026-01-01 09:00', 'FREQ=DAILY', true, false, null),   -- final failure, same time as 1
    (3, 1, 1, 1, 1, '2026-01-01 09:00', 'FREQ=DAILY', true, false, null),   -- pending retry
    (4, 1, 1, 1, 1, '2026-01-01 09:00', 'FREQ=DAILY', true, false, null),   -- pending row of an occurrence already sent
    (5, 1, 1, 1, 1, '2026-01-01 09:00', 'FREQ=DAILY', true, false, null),   -- pending row 30 hours late
    (6, 1, 1, 1, 1, '2026-01-01 09:00', 'FREQ=DAILY', false, true, null),   -- paused for credits, with a stray pending row
    (7, 2, 2, 2, 2, '2026-01-01 09:00', 'FREQ=DAILY', true, false, null),   -- user 2: sent
    (8, 1, 1, 1, 1, '2026-01-01 09:00', 'FREQ=DAILY', false, false, 'rejected: bad'); -- paused by its failure

INSERT INTO attempts (attempt_id, user_id, schedule_id, device_id, contact_id, scheduled_for, status, body, error, retryable, wa_message_id, sent_at, created_at)
OVERRIDING SYSTEM VALUE VALUES
    (101, 1, 1, null, null, now() - interval '3 days', 'failed', 'Hi Ann', 'connect: down', true, null, null, now() - interval '3 days'),
    (102, 1, 1, null, null, now() - interval '3 days', 'failed', 'Hi Ann', 'connect: down', true, null, null, now() - interval '3 days' + interval '10 minutes'),
    (103, 1, 1, null, null, now() - interval '3 days', 'sent', 'Hi Ann', null, false, 'wa103', now() - interval '3 days' + interval '40 minutes', now() - interval '3 days' + interval '40 minutes'),
    (201, 1, null, 1, 1, now() - interval '2 days', 'sent', 'One-time hello', null, false, 'wa201', now() - interval '2 days', now() - interval '2 days'),
    (301, 1, 2, null, null, now() - interval '3 days', 'failed', 'Hi Ann', 'connect: down', true, null, null, now() - interval '3 days'),
    (302, 1, 2, null, null, now() - interval '3 days', 'failed', 'Hi Ann v2', 'rejected: no', false, null, null, now() - interval '3 days' + interval '10 minutes'),
    (401, 1, 3, null, null, now() - interval '15 minutes', 'failed', 'Hi Ann', 'connect: down', true, null, null, now() - interval '15 minutes'),
    (501, 1, 4, null, null, now() - interval '30 hours', 'sent', 'Hi Ann', null, false, 'wa501', now() - interval '30 hours', now() - interval '30 hours'),
    (601, 1, null, 1, 1, now() - interval '1 day', 'failed', 'Unsent hello', 'device is not paired', false, null, null, now() - interval '1 day'),
    (701, 2, 7, null, null, now() - interval '1 day', 'sent', 'Yo', null, false, 'wa701', now() - interval '1 day', now() - interval '1 day'),
    (801, 1, 8, null, null, now() - interval '4 days', 'failed', 'Hi Ann', 'rejected: bad', false, null, null, now() - interval '4 days');

INSERT INTO credit_spends (user_id, attempt_id, created_at) VALUES
    (1, 103, now() - interval '3 days' + interval '40 minutes'),
    (1, 201, now() - interval '2 days'),
    (1, null, now() - interval '5 days'),    -- what was sent had been deleted during the send
    (1, 999, now() - interval '6 days'),     -- its attempt was deleted with its schedule
    (1, 501, now() - interval '30 hours'),
    (2, 701, now() - interval '1 day'),
    (2, null, now() - interval '1 day');

INSERT INTO next_run (user_id, schedule_id, device_id, contact_id, body, media, run_at, scheduled_for, tries) VALUES
    (1, 3, null, null, null, null, now() + interval '10 minutes', now() - interval '15 minutes', 1),
    (1, 4, null, null, null, null, now() - interval '30 hours', now() - interval '30 hours', 0),
    (1, 5, null, null, null, null, now() - interval '30 hours', now() - interval '30 hours', 0),
    (1, 6, null, null, null, null, now() + interval '1 hour', now() + interval '1 hour', 0),
    (1, null, 1, 1, 'Later', 'abcdefghijklmnop.avif', now() + interval '20 minutes', now() + interval '20 minutes', 0);
`

type Run = { run_at_id: number; user_id: number; schedule_id: number | null; device_id: number | null; contact_id: number | null; at: Date; recipient_name: string | null; recipient_phone: string | null; body: string | null; media: string | null }
type Sent = { run_at_id: number; user_id: number; status: string; error: string | null; created_at: Date }

test("the old rows become runs and results: balances kept, one run per occurrence, only what was still to send pending", async () => {
    await onOldSchema(async (trx) => {
        await sql.raw(SEED).execute(trx)
        const now = (await rows<{ now: Date }>(trx, "select now()"))[0]!.now
        const ago = (ms: number) => new Date(now.getTime() - ms)
        const HOUR = 3600_000
        const oldBalances = await rows(trx, "select user_id, count(*)::int as n from credit_spends group by user_id order by user_id")

        await migrate(trx)

        // Credits: one `sent` result per old spend.
        expect(await rows(trx, "select user_id, count(*)::int as n from sent where status = 'sent' group by user_id order by user_id")).toEqual(oldBalances)
        expect(oldBalances).toEqual([{ user_id: 1, n: 5 }, { user_id: 2, n: 2 }])

        const runs = await rows<Run>(trx, "select * from run_at order by run_at_id")
        const sent = await rows<Sent>(trx, "select * from sent order by run_at_id")
        const result = (id: number) => sent.find((s) => s.run_at_id === id)
        const run = (id: number) => runs.find((r) => r.run_at_id === id)

        // Sent after two failed tries: one run, the sent attempt's, as sent to the current contact.
        expect(runs.filter((r) => r.schedule_id === 1)).toEqual([
            { run_at_id: 103, user_id: 1, schedule_id: 1, device_id: null, contact_id: null, at: ago(3 * 24 * HOUR), recipient_name: "Ann Lee", recipient_phone: "972511111111", body: "Hi Ann", media: null },
        ])
        expect(result(103)).toEqual({ run_at_id: 103, user_id: 1, status: "sent", error: null, created_at: new Date(ago(3 * 24 * HOUR).getTime() + 40 * 60_000) })
        // A one-time message keeps its device and contact.
        expect(run(201)).toMatchObject({ schedule_id: null, device_id: 1, contact_id: 1, body: "One-time hello", recipient_name: "Ann Lee" })
        expect(result(201)?.status).toBe("sent")
        // Final failure: one run, from the latest try.
        expect(runs.filter((r) => r.schedule_id === 2)).toMatchObject([{ run_at_id: 302, at: ago(3 * 24 * HOUR), body: "Hi Ann v2", recipient_name: null }])
        expect(result(302)).toEqual({ run_at_id: 302, user_id: 1, status: "failed", error: "rejected: no", created_at: new Date(ago(3 * 24 * HOUR).getTime() + 10 * 60_000) })
        expect(run(601)).toMatchObject({ schedule_id: null, device_id: 1, contact_id: 1, body: "Unsent hello" })
        expect(result(601)).toMatchObject({ status: "failed", error: "device is not paired" })
        expect(result(801)).toMatchObject({ status: "failed", error: "rejected: bad" })
        expect(result(701)).toMatchObject({ user_id: 2, status: "sent" })
        // A row already sent is not pending again; its occurrence has the one run that was sent.
        expect(runs.filter((r) => r.schedule_id === 4).map((r) => r.run_at_id)).toEqual([501])
        // A pending row too late to send is recorded as missed (one due within the last 24 hours stops the migration).
        const late = runs.filter((r) => r.schedule_id === 5)
        expect(late).toMatchObject([{ at: ago(30 * HOUR) }])
        expect(result(late[0]!.run_at_id)).toMatchObject({ status: "missed", error: null })
        expect(result(late[0]!.run_at_id)!.created_at.getTime()).toBeGreaterThanOrEqual(now.getTime())
        // A paused schedule keeps no pending run.
        expect(runs.filter((r) => r.schedule_id === 6)).toEqual([])

        // Pending: the retry, at its new time (its failed tries leave no run), and the one-time message still to send.
        const pending = runs.filter((r) => !result(r.run_at_id))
        expect(pending).toMatchObject([
            { user_id: 1, schedule_id: 3, device_id: null, contact_id: null, at: new Date(now.getTime() + 10 * 60_000), body: null, media: null },
            { user_id: 1, schedule_id: null, device_id: 1, contact_id: 1, at: new Date(now.getTime() + 20 * 60_000), body: "Later", media: "abcdefghijklmnop.avif" },
        ])
        expect(runs.filter((r) => r.schedule_id === 3)).toHaveLength(1)

        // Spends without an attempt (none, or deleted): a result without a run, charged at the same time.
        const orphans = sent.filter((s) => s.status === "sent" && !run(s.run_at_id))
        expect(orphans.map((s) => [s.user_id, s.created_at])).toEqual([
            [1, ago(5 * 24 * HOUR)],
            [1, ago(6 * 24 * HOUR)],
            [2, ago(24 * HOUR)],
        ])
        expect(runs).toHaveLength(10)
        expect(sent).toHaveLength(11)

        // Ids never collide: new runs take ids after every chosen one, and results without a run keep theirs.
        const ids = [...runs, ...sent].map((r) => r.run_at_id)
        const [fresh] = await rows<{ run_at_id: number }>(trx, "insert into run_at (user_id, schedule_id, at) values (1, 1, now() + interval '1 day') returning run_at_id")
        expect(fresh!.run_at_id).toBeGreaterThan(Math.max(...ids))

        // The old tables are renamed, so old code fails instead of sending.
        const tables = await rows<{ table_name: string }>(trx, "select table_name from information_schema.tables where table_schema = 'mig' order by table_name")
        const names = tables.map((t) => t.table_name)
        expect(names).toEqual(expect.arrayContaining(["old_next_run", "old_attempts", "old_credit_spends", "run_at", "sent"]))
        expect(names).not.toContain("next_run")
        expect(names).not.toContain("attempts")
        expect(names).not.toContain("credit_spends")
    })
})

test("running it twice fails and changes nothing", async () => {
    await onOldSchema(async (trx) => {
        await sql.raw(SEED).execute(trx)
        await migrate(trx)
        const before = await rows(trx, "select (select count(*) from run_at)::int as runs, (select count(*) from sent)::int as sent")
        expect((await failure(trx, () => migrate(trx)))?.message).toContain('relation "next_run" does not exist')
        expect(await rows(trx, "select (select count(*) from run_at)::int as runs, (select count(*) from sent)::int as sent")).toEqual(before)
    })
})

test("a sent attempt without its spend stops the migration, and nothing of it remains", async () => {
    await onOldSchema(async (trx) => {
        await sql.raw(SEED).execute(trx)
        await sql.raw("delete from credit_spends where attempt_id = 701").execute(trx)
        const e = await failure(trx, () => migrate(trx))
        expect(e?.message).toContain("sent attempt without a credit spend")
        const tables = await rows<{ n: number }>(trx, "select count(*)::int as n from information_schema.tables where table_schema = 'mig' and table_name in ('run_at', 'sent', 'old_next_run')")
        expect(tables).toEqual([{ n: 0 }])
        expect(await rows(trx, "select count(*)::int as n from next_run")).toEqual([{ n: 5 }])
    })
})

test("a row the old worker may be sending stops the migration", async () => {
    for (const due of ["now() - interval '23 hours'", "now()", "now() + interval '1 minute'"]) {
        await onOldSchema(async (trx) => {
            await sql.raw(SEED).execute(trx)
            await sql.raw(`update next_run set run_at = ${due} where schedule_id = 3`).execute(trx)
            expect((await failure(trx, () => migrate(trx)))?.message).toContain("a next_run row is due")
            expect(await rows(trx, "select count(*)::int as n from information_schema.tables where table_schema = 'mig' and table_name = 'run_at'")).toEqual([{ n: 0 }])
        })
    }
})

test("the due check measures from when the migration runs, not from when its transaction began", async () => {
    await onOldSchema(async (trx) => {
        await sql.raw(SEED).execute(trx)
        // Not due at the transaction's start; due within 2 minutes once the migration runs, 2 seconds later.
        await sql.raw("update next_run set run_at = now() + interval '2 minutes 1 second' where schedule_id = 3; select pg_sleep(2)").execute(trx)
        expect((await failure(trx, () => migrate(trx)))?.message).toContain("a next_run row is due")
    })
})

test("a run and an old row on the same schedule and time stop the migration", async () => {
    await onOldSchema(async (trx) => {
        await sql.raw(SEED).execute(trx)
        // The retry was moved to the very time of an earlier occurrence of its schedule.
        await sql.raw("update next_run set run_at = now() - interval '3 days' where schedule_id = 3").execute(trx)
        await sql.raw("update attempts set schedule_id = 3 where attempt_id = 103").execute(trx)
        expect((await failure(trx, () => migrate(trx)))?.message).toContain("run_at_schedule_id_at_key")
    })
})

/** The later migrations that change `run_at` again. */
const LATER = await Promise.all(["2026-12-10-groups", "2026-12-11-group-schedules"].map((name) => Bun.file(`${import.meta.dir}/${name}.sql`).text()))
const migrateLater = async (trx: Trx) => {
    for (const text of LATER) await sql.raw(text).execute(trx)
}

/** The definition of a table as the catalog has it, with schema names left out. */
async function definition(trx: Trx, schema: string, table: string) {
    const unqualified = (s: string) => s.replaceAll(`${schema}.`, "").replaceAll("public.", "").replaceAll("mig.", "")
    const columns = await rows(
        trx,
        `select column_name, data_type, is_nullable, column_default, is_identity, identity_generation, ordinal_position
         from information_schema.columns where table_schema = '${schema}' and table_name = '${table}' order by ordinal_position`,
    )
    const constraints = await rows<{ conname: string; def: string }>(
        trx,
        `select conname, pg_get_constraintdef(c.oid) as def from pg_constraint c join pg_class t on t.oid = c.conrelid
         join pg_namespace n on n.oid = t.relnamespace where n.nspname = '${schema}' and t.relname = '${table}' order by conname`,
    )
    const indexes = await rows<{ indexname: string; indexdef: string }>(trx, `select indexname, indexdef from pg_indexes where schemaname = '${schema}' and tablename = '${table}' order by indexname`)
    return {
        columns,
        constraints: constraints.map((c) => ({ ...c, def: unqualified(c.def) })),
        indexes: indexes.map((i) => ({ ...i, indexdef: unqualified(i.indexdef.replace(` ON ${schema}.`, " ON ")) })),
    }
}

test("the migrated tables are as db.sql declares them", async () => {
    await onOldSchema(async (trx) => {
        await migrate(trx)
        await migrateLater(trx)
        for (const table of ["run_at", "sent"]) {
            const migrated = await definition(trx, "mig", table)
            expect(migrated.columns.length).toBeGreaterThan(0)
            expect(migrated).toEqual(await definition(trx, "public", table))
        }
    })
})

const BACKFILL = await Bun.file(`${import.meta.dir}/2026-11-24-credit-spends-backfill.sql`).text()

test("the credit backfill charges each sent attempt without a spend, once, and the migration then passes", async () => {
    await onOldSchema(async (trx) => {
        await sql.raw(SEED).execute(trx)
        await sql.raw("delete from credit_spends where attempt_id = 701").execute(trx)
        const spends = () => rows(trx, "select count(*)::int as n from credit_spends")
        await sql.raw(BACKFILL).execute(trx)
        expect(await spends()).toEqual([{ n: 7 }])
        await sql.raw(BACKFILL).execute(trx)
        expect(await spends()).toEqual([{ n: 7 }])
        await migrate(trx)
    })
})

const DROP_OLD = await Bun.file(`${import.meta.dir}/2026-12-09-drop-old-sending.sql`).text()

test("the later drop removes the old tables and columns, leaving the schema as db.sql declares it", async () => {
    await onOldSchema(async (trx) => {
        await sql.raw(SEED).execute(trx)
        await migrate(trx)
        const kept = "select (select count(*) from run_at)::int as runs, (select count(*) from sent)::int as sent, (select count(*) from schedules)::int as schedules"
        const before = await rows(trx, kept)
        await sql.raw(DROP_OLD).execute(trx)
        expect(await rows(trx, kept)).toEqual(before)
        const names = async (schema: string, text: string) => (await rows<{ name: string }>(trx, text.replace("$schema", `'${schema}'`))).map((r) => r.name)
        const tables = await names("mig", "select table_name as name from information_schema.tables where table_schema = $schema")
        for (const gone of ["old_next_run", "old_attempts", "old_credit_spends"]) expect(tables).not.toContain(gone)
        const columns = "select column_name as name from information_schema.columns where table_schema = $schema and table_name = 'schedules' order by column_name"
        expect(await names("mig", columns)).toEqual(await names("public", columns))
        // Nothing is left to roll back to.
        expect(await failure(trx, () => sql.raw(ROLLBACK).execute(trx))).toBeInstanceOf(Error)
        await migrateLater(trx)
        for (const table of ["run_at", "sent"]) expect(await definition(trx, "mig", table)).toEqual(await definition(trx, "public", table))
    })
})

const ROLLBACK = await Bun.file(`${import.meta.dir}/2026-12-02-runs-rollback.sql`).text()
const CHECK = await Bun.file(`${import.meta.dir}/2026-12-02-runs-check.sql`).text()

test("the pre-checks run in a read-only transaction", async () => {
    await onOldSchema(async (trx) => {
        await sql.raw(SEED).execute(trx)
        await sql.raw("savepoint checks; set local transaction_read_only = on").execute(trx)
        await sql.raw(CHECK).execute(trx)
        expect(await failure(trx, () => sql.raw("insert into users (email) values ('c@test')").execute(trx))).toBeInstanceOf(Error)
    })
})

test("the rollback restores the old tables, and nothing the new system finished or paused is sent again", async () => {
    await onOldSchema(async (trx) => {
        await sql.raw(SEED).execute(trx)
        await sql.raw(`
            INSERT INTO schedules (schedule_id, user_id, device_id, contact_id, template_id, dtstart, rrule) OVERRIDING SYSTEM VALUE
                VALUES (9, 1, 1, 1, 1, '2026-01-01 09:00', 'FREQ=DAILY');
            INSERT INTO next_run (user_id, schedule_id, run_at, scheduled_for) VALUES (1, 9, now() + interval '3 hours', now() + interval '3 hours');
        `).execute(trx)
        const tablesBefore = ["next_run", "attempts", "credit_spends"]
        const before = await Promise.all(tablesBefore.map((t) => definition(trx, "mig", t)))
        await migrate(trx)

        // On the new release: the retry fails after WhatsApp got it, and schedule 9 is paused (its pending run dropped).
        await sql.raw(`
            INSERT INTO sent (run_at_id, user_id, status, error) SELECT run_at_id, user_id, 'failed', 'rejected: no' FROM run_at WHERE schedule_id = 3;
            UPDATE schedules SET active = false WHERE schedule_id = 9;
            DELETE FROM run_at WHERE schedule_id = 9;
        `).execute(trx)
        await sql.raw(ROLLBACK).execute(trx)

        const tables = (await rows<{ table_name: string }>(trx, "select table_name from information_schema.tables where table_schema = 'mig'")).map((t) => t.table_name)
        expect(tables).toEqual(expect.arrayContaining(tablesBefore))
        for (const gone of ["run_at", "sent", "old_next_run", "old_attempts", "old_credit_spends"]) expect(tables).not.toContain(gone)
        // Columns, constraints and indexes as they were.
        expect(await Promise.all(tablesBefore.map((t) => definition(trx, "mig", t)))).toEqual(before)

        // Left to send: only the one-time message (schedule 4's row goes too: its occurrence has a run that was sent).
        expect(await rows(trx, "select schedule_id, body from next_run order by run_id")).toEqual([{ schedule_id: null, body: "Later" }])
        // The old planner plans after a schedule's latest attempt: past the failed retry, and past the missed row of 5.
        // (New attempts take ids from 1; the seed's start at 101.)
        const now = (await rows<{ now: Date }>(trx, "select now()"))[0]!.now
        expect(await rows(trx, "select schedule_id, scheduled_for, status, error from attempts where attempt_id < 100 order by schedule_id")).toEqual([
            { schedule_id: 3, scheduled_for: new Date(now.getTime() + 10 * 60_000), status: "failed", error: "rejected: no" },
            { schedule_id: 5, scheduled_for: new Date(now.getTime() - 30 * 3600_000), status: "failed", error: "missed" },
        ])
        // The identity sequences go on where they were (6 next_run rows were inserted before).
        const [run] = await rows<{ run_id: number }>(trx, "insert into next_run (user_id, schedule_id, run_at, scheduled_for) values (1, 1, now(), now()) returning run_id")
        expect(run!.run_id).toBe(7)
    })
})

test("the rollback is refused while the new worker may be sending a run", async () => {
    for (const due of ["clock_timestamp()", "clock_timestamp() - interval '70 minutes'", "clock_timestamp() + interval '1 minute'"]) {
        await onOldSchema(async (trx) => {
            await sql.raw(SEED).execute(trx)
            await migrate(trx)
            await sql.raw(`INSERT INTO run_at (user_id, schedule_id, at) VALUES (1, 1, ${due})`).execute(trx)
            expect((await failure(trx, () => sql.raw(ROLLBACK).execute(trx)))?.message).toContain("the new worker may be sending it")
            expect(await rows(trx, "select count(*)::int as n from run_at")).toEqual([{ n: 11 }])
        })
    }
})

test("the rollback is refused once a message was sent on the new tables", async () => {
    await onOldSchema(async (trx) => {
        await sql.raw(SEED).execute(trx)
        await migrate(trx)
        await sql.raw("INSERT INTO sent (run_at_id, user_id, status) SELECT run_at_id, user_id, 'sent' FROM run_at WHERE schedule_id IS NULL AND body = 'Later'").execute(trx)
        expect((await failure(trx, () => sql.raw(ROLLBACK).execute(trx)))?.message).toContain("messages were sent on the new tables")
        expect(await rows(trx, "select count(*)::int as n from run_at")).toEqual([{ n: 10 }])
    })
})
