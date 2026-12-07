import { afterAll, expect, test } from "bun:test"
import { db, type SentStatus } from "../db"
import { LOOKAHEAD_MS, MISSED_LOOKBACK_MS, RUN_LATE_MS } from "./limits"
import { setPushSpy } from "./push"
import { getUsage } from "./quota"
import { dropPending, markMissed, pendingRuns, recordResult, type Outcome } from "./runs"
import { seedRun, seedSchedule } from "./test-seed"
import { failWrites } from "./test-util"

type Schedule = Awaited<ReturnType<typeof seedSchedule>>

const MIN = 60_000
const H = 60 * MIN
const DAY = 24 * H

let pushes: [number, string[]][] = []
setPushSpy((user_id, stores) => void pushes.push([user_id, stores]))
afterAll(() => setPushSpy(null))

const sent: Outcome = { status: "sent", recipient_name: "Ann Lee", recipient_phone: "972500000000", body: "Hi Ann" }
const runOf = (run_at_id: number) => db.selectFrom("run_at").selectAll().where("run_at_id", "=", run_at_id).executeTakeFirst()
const resultOf = (run_at_id: number) => db.selectFrom("sent").selectAll().where("run_at_id", "=", run_at_id).executeTakeFirst()
const setResult = (s: Schedule, run_at_id: number, status: SentStatus, created_at = new Date()) =>
    db.insertInto("sent").values({ run_at_id, user_id: s.user_id, status, created_at }).execute()
const balanceOf = async (user_id: number) => (await getUsage(user_id)).credits.balance

/** A one-time run of the schedule's user, from `device_id`. */
const seedOneTime = async (s: Schedule, device_id: number, at: Date) =>
    (await db.insertInto("run_at").values({ user_id: s.user_id, device_id, contact_id: s.contact_id, body: "Once", at }).returning("run_at_id").executeTakeFirstOrThrow()).run_at_id

// ---------------------------------------------------------------------------
// pendingRuns
// ---------------------------------------------------------------------------

test("pending runs are those from 1 h ago to 45 min ahead without a result", async () => {
    const s = await seedSchedule()
    const now = new Date()
    const at = (minutes: number) => new Date(now.getTime() + minutes * MIN)
    await seedRun(s, at(46))
    const ahead = await seedRun(s, at(44))
    await setResult(s, await seedRun(s, at(0)), "failed")
    const late = await seedRun(s, at(-59))
    await seedRun(s, at(-61))

    expect(await pendingRuns(now, { userId: s.user_id })).toEqual([
        { run_id: late, device_id: s.device_id, at: at(-59) },
        { run_id: ahead, device_id: s.device_id, at: at(44) },
    ])
})

test("both ends of the pending window are included", async () => {
    const s = await seedSchedule()
    const now = new Date()
    const first = await seedRun(s, new Date(now.getTime() - RUN_LATE_MS))
    const last = await seedRun(s, new Date(now.getTime() + LOOKAHEAD_MS))
    await seedRun(s, new Date(now.getTime() - RUN_LATE_MS - 1))
    await seedRun(s, new Date(now.getTime() + LOOKAHEAD_MS + 1))

    expect((await pendingRuns(now, { userId: s.user_id })).map((r) => r.run_id)).toEqual([first, last])
})

test("a one-time run has its own device, and pending runs can be limited to a user, device or run", async () => {
    const s = await seedSchedule()
    const other = await seedSchedule({ user_id: s.user_id })
    const stranger = await seedSchedule()
    const now = new Date()
    const scheduled = await seedRun(s, new Date(now.getTime() - 3 * MIN))
    const oneTime = await seedOneTime(s, other.device_id, new Date(now.getTime() - 2 * MIN))
    const second = await seedRun(other, new Date(now.getTime() - MIN))
    const foreign = await seedRun(stranger, now)
    const ids = async (only?: Parameters<typeof pendingRuns>[1]) => (await pendingRuns(now, only)).map((r) => r.run_id)

    expect(await ids({ userId: s.user_id })).toEqual([scheduled, oneTime, second])
    expect(await ids({ deviceId: other.device_id })).toEqual([oneTime, second])
    expect((await pendingRuns(now, { runId: oneTime }))[0]!.device_id).toBe(other.device_id)
    expect(await ids({ runId: second })).toEqual([second])
    expect(await ids({ userId: stranger.user_id, runId: second })).toEqual([])
    const all = await ids()
    for (const id of [scheduled, oneTime, second, foreign]) expect(all).toContain(id)
})

// ---------------------------------------------------------------------------
// markMissed
// ---------------------------------------------------------------------------

// A time of its own, so that no other test's runs are in the window and the count is exact.
const PAST = new Date("2001-06-15T12:00:00Z")
const before = (ms: number) => new Date(PAST.getTime() - ms)

test("marks missed only between 7 days and 1 hour ago", async () => {
    const s = await seedSchedule()
    const tooOld = await seedRun(s, before(8 * DAY))
    const missed = await seedRun(s, before(2 * H))
    const recent = await seedRun(s, before(30 * MIN))

    expect(await markMissed(PAST)).toBe(1)
    expect(await resultOf(missed)).toMatchObject({ user_id: s.user_id, status: "missed", error: null })
    expect(await resultOf(tooOld)).toBeUndefined()
    expect(await resultOf(recent)).toBeUndefined()
    expect(await markMissed(PAST)).toBe(0)
})

test("the missed window includes 7 days ago, not 1 hour ago, and leaves results alone", async () => {
    const s = await seedSchedule()
    const oldest = await seedRun(s, before(MISSED_LOOKBACK_MS))
    const tooOld = await seedRun(s, before(MISSED_LOOKBACK_MS + 1))
    const stillPending = await seedRun(s, before(RUN_LATE_MS))
    const done = await seedRun(s, before(3 * H))
    await setResult(s, done, "sent")

    expect(await markMissed(PAST)).toBe(1)
    expect((await resultOf(oldest))?.status).toBe("missed")
    expect(await resultOf(tooOld)).toBeUndefined()
    expect(await resultOf(stillPending)).toBeUndefined()
    expect((await resultOf(done))?.status).toBe("sent")
})

test("marking missed pings the dashboard of each affected user once", async () => {
    const a = await seedSchedule()
    const b = await seedSchedule()
    const bystander = await seedSchedule()
    await seedRun(a, before(2 * H))
    await seedRun(a, before(3 * H))
    await seedRun(b, before(2 * H))
    await seedRun(bystander, before(30 * MIN))
    pushes = []

    expect(await markMissed(PAST)).toBe(3)
    expect(pushes.toSorted(([x], [y]) => x - y)).toEqual([
        [a.user_id, ["schedules"]],
        [b.user_id, ["schedules"]],
    ])

    pushes = []
    expect(await markMissed(PAST)).toBe(0)
    expect(pushes).toEqual([])
})

test("marking missed passes over a run that is locked, instead of waiting for it", async () => {
    const s = await seedSchedule()
    const held = await seedRun(s, before(4 * H))
    const free = await seedRun(s, before(5 * H))

    await db.transaction().execute(async (trx) => {
        await trx.selectFrom("run_at").select("run_at_id").where("run_at_id", "=", held).forUpdate().execute()
        expect(await markMissed(PAST)).toBe(1)
    })
    expect((await resultOf(free))?.status).toBe("missed")
    expect(await resultOf(held)).toBeUndefined()
    expect(await markMissed(PAST)).toBe(1)
})

// ---------------------------------------------------------------------------
// recordResult
// ---------------------------------------------------------------------------

test("a sent result is stored with the recipient and body, costs a credit and pings the dashboard", async () => {
    const s = await seedSchedule()
    const run_id = await seedRun(s, new Date())
    const balance = await balanceOf(s.user_id)
    pushes = []

    await recordResult({ run_id, user_id: s.user_id }, sent)

    expect(await resultOf(run_id)).toMatchObject({ user_id: s.user_id, status: "sent", error: null })
    expect(await runOf(run_id)).toMatchObject({ recipient_name: "Ann Lee", recipient_phone: "972500000000", body: "Hi Ann" })
    expect(await balanceOf(s.user_id)).toBe(balance - 1)
    expect(pushes).toContainEqual([s.user_id, ["schedules", "credits", "limits"]])
})

test("a failure keeps what it does not name", async () => {
    const s = await seedSchedule()
    const run_id = await seedOneTime(s, s.device_id, new Date())
    const balance = await balanceOf(s.user_id)

    await recordResult({ run_id, user_id: s.user_id }, { status: "failed", error: "rejected" })

    expect(await resultOf(run_id)).toMatchObject({ status: "failed", error: "rejected" })
    expect(await runOf(run_id)).toMatchObject({ recipient_name: null, recipient_phone: null, body: "Once" })
    expect(await balanceOf(s.user_id)).toBe(balance)
})

test("a result replaces missed", async () => {
    const s = await seedSchedule()
    const run_id = await seedRun(s, before(2 * H))
    await markMissed(PAST)
    expect((await resultOf(run_id))?.status).toBe("missed")
    const earlier = new Date(Date.now() - 2 * DAY)
    await db.updateTable("sent").set({ created_at: earlier }).where("run_at_id", "=", run_id).execute()

    await recordResult({ run_id, user_id: s.user_id }, sent)

    const result = (await resultOf(run_id))!
    expect(result).toMatchObject({ status: "sent", error: null })
    // The daily limit counts from when it was sent.
    expect(result.created_at.getTime()).toBeGreaterThan(earlier.getTime() + DAY)
    expect((await runOf(run_id))?.body).toBe("Hi Ann")
})

test("recording twice changes nothing and costs one credit", async () => {
    const s = await seedSchedule()
    const run_id = await seedRun(s, new Date())
    const balance = await balanceOf(s.user_id)
    await recordResult({ run_id, user_id: s.user_id }, sent)
    const first = await resultOf(run_id)

    await recordResult({ run_id, user_id: s.user_id }, sent)
    await recordResult({ run_id, user_id: s.user_id }, { status: "failed", error: "x", body: "other" })

    expect(await resultOf(run_id)).toEqual(first!)
    expect((await runOf(run_id))?.body).toBe("Hi Ann")
    expect(await balanceOf(s.user_id)).toBe(balance - 1)
})

test("a run deleted during the send is still recorded and charged", async () => {
    const s = await seedSchedule()
    const run_id = await seedRun(s, new Date())
    const balance = await balanceOf(s.user_id)
    await db.deleteFrom("schedules").where("schedule_id", "=", s.schedule_id).execute()

    await recordResult({ run_id, user_id: s.user_id }, sent)

    expect(await resultOf(run_id)).toMatchObject({ user_id: s.user_id, status: "sent" })
    expect(await balanceOf(s.user_id)).toBe(balance - 1)
})

test("a result does not touch another user's run", async () => {
    const s = await seedSchedule()
    const other = await seedSchedule()
    const run_id = await seedRun(s, new Date())

    await recordResult({ run_id, user_id: other.user_id }, sent)

    expect((await runOf(run_id))?.body).toBeNull()
})

test("a user deleted during the send is given up quietly", async () => {
    const s = await seedSchedule()
    const run_id = await seedRun(s, new Date())
    await db.deleteFrom("users").where("user_id", "=", s.user_id).execute()
    await expect(recordResult({ run_id, user_id: s.user_id }, { status: "failed", error: "x" })).resolves.toBeUndefined()
    expect(await resultOf(run_id)).toBeUndefined()
})

test("a write that fails is thrown, so that it is tried again", async () => {
    const s = await seedSchedule()
    const run_id = await seedRun(s, new Date())
    const restore = await failWrites("sent", s.user_id)
    try {
        await expect(recordResult({ run_id, user_id: s.user_id }, sent)).rejects.toThrow("writes fail (test)")
    } finally {
        await restore()
    }
    expect((await runOf(run_id))?.body).toBeNull()
})

test("a run whose result is being recorded survives a pause or edit", async () => {
    const s = await seedSchedule()
    const run_id = await seedRun(s, new Date())
    let recording!: Promise<void>
    let dropping!: Promise<void>
    const rollback = new Error("rollback")

    // An uncommitted result of the same run holds recordResult at its insert, after whatever it locks before that; the drop
    // starts then. Rolled back, so recordResult writes the only result.
    await db
        .transaction()
        .execute(async (trx) => {
            await trx.insertInto("sent").values({ run_at_id: run_id, user_id: s.user_id, status: "missed" }).execute()
            // Nothing to write to the run: the lock must not depend on that.
            recording = recordResult({ run_id, user_id: s.user_id }, { status: "failed", error: "x" })
            await Bun.sleep(100)
            dropping = db.transaction().execute((t) => dropPending(t, s.user_id, [s.schedule_id]))
            await Bun.sleep(100)
            throw rollback
        })
        .catch((e) => {
            if (e !== rollback) throw e
        })
    await Promise.all([recording, dropping])

    expect(await runOf(run_id)).toBeDefined()
    expect((await resultOf(run_id))?.status).toBe("failed")
})
