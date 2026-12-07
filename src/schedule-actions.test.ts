// The user's actions on schedules (docs/scheduling.md, "User Actions"): one transaction each, the new run handed to the
// worker after the commit, runs with a result never touched.
import { afterEach, beforeEach, expect, setDefaultTimeout, test } from "bun:test"
import { db } from "../db"
import { NotFoundError, addSchedule, addSchedules, deleteContact, deleteSchedule, editSchedule, listSchedules, sendMessage, setScheduleActive, setTimezone } from "./api"
import app from "./app"
import { grantCredits } from "./credits"
import { setEnqueue } from "./dispatch"
import { BASE, RUN_LATE_MS } from "./limits"
import { pauseAll } from "./pause"
import { setPushSpy } from "./push"
import { getBalance } from "./quota"
import { recordResult, type QueuedRun } from "./runs"
import { shouldSend } from "./should-send"
import { seedRun, seedSchedule } from "./test-seed"
import { cookieFor, makeUser, spendCredits } from "./test-util"

setDefaultTimeout(30_000)

type Schedule = Awaited<ReturnType<typeof seedSchedule>>

const MIN = 60_000
const H = 60 * MIN

let queued: QueuedRun[][] = []
beforeEach(() => {
    queued = []
    setEnqueue(async (runs) => void queued.push(runs))
})
afterEach(() => setEnqueue(null))

/** What was handed to the worker so far (queueRuns hands over after a tick). */
const handed = async () => {
    await Bun.sleep(20)
    return queued.flat()
}

/** Wall-clock time (the user's zone is UTC) `ms` from now, on a whole minute, as dtstart. */
const wall = (ms: number) => new Date(Math.ceil((Date.now() + ms) / MIN) * MIN).toISOString().slice(0, 19)
const runsOf = (s: { schedule_id: number }) => db.selectFrom("run_at").select(["run_at_id", "at"]).where("schedule_id", "=", s.schedule_id).orderBy("at").execute()
const runOf = (run_at_id: number) => db.selectFrom("run_at").selectAll().where("run_at_id", "=", run_at_id).executeTakeFirst()
const sentOf = (run_at_id: number) => db.selectFrom("sent").select("status").where("run_at_id", "=", run_at_id).executeTakeFirst()
const scheduleOf = (s: { schedule_id: number }) => db.selectFrom("schedules").select(["active", "completed"]).where("schedule_id", "=", s.schedule_id).executeTakeFirstOrThrow()
const spec = (s: Schedule, dtstart: string) => ({ title: "x", device_id: s.device_id, contact_id: s.contact_id, template_id: s.template_id, dtstart, rrule: "FREQ=DAILY" })
/** A run of `s` that already has a result. */
const finishedRun = async (s: Schedule, at: Date, status: "sent" | "failed" | "missed" = "sent") => {
    const id = await seedRun(s, at)
    await db.insertInto("sent").values({ run_at_id: id, user_id: s.user_id, status }).execute()
    return id
}

test("creating a schedule plans one run and hands it to the worker", async () => {
    const s = await seedSchedule()
    const added = await addSchedule(s.user_id, spec(s, wall(10 * MIN)))
    const runs = await runsOf(added)
    expect(runs).toHaveLength(1)
    expect(await handed()).toEqual([{ run_id: runs[0]!.run_at_id, device_id: s.device_id, at: runs[0]!.at }])
    expect(added.next_run).toEqual(runs[0]!.at)
})

test("a batch plans one run for each new schedule and hands them over", async () => {
    const s = await seedSchedule()
    const { created } = await addSchedules(s.user_id, { schedules: [spec(s, wall(10 * MIN)), spec(s, wall(20 * MIN))] })
    const runs = (await Promise.all(created.map(runsOf))).flat()
    expect(runs).toHaveLength(2)
    expect((await handed()).map((r) => r.run_id).sort()).toEqual(runs.map((r) => r.run_at_id).sort())
})

test("a run far ahead is planned but left for the planner to hand over", async () => {
    const s = await seedSchedule()
    const added = await addSchedule(s.user_id, spec(s, "2099-01-01T09:00"))
    expect(await runsOf(added)).toHaveLength(1)
    expect(await handed()).toEqual([])
})

test("editing replaces the pending run and keeps a run with a result", async () => {
    const s = await seedSchedule({ rrule: "FREQ=DAILY", dtstart: wall(-2 * 24 * H) })
    const done = await finishedRun(s, new Date(Date.now() - 24 * H))
    const pending = await seedRun(s, new Date(Date.now() + 5 * MIN))
    await editSchedule(s.user_id, { ...spec(s, wall(15 * MIN)), schedule_id: s.schedule_id })
    expect(await runOf(pending)).toBeUndefined()
    expect(await runOf(done)).toBeDefined()
    const runs = (await runsOf(s)).filter((r) => r.run_at_id !== done)
    expect(runs).toHaveLength(1)
    expect(await handed()).toContainEqual({ run_id: runs[0]!.run_at_id, device_id: s.device_id, at: runs[0]!.at })
})

test("editing a schedule plans it from its stored rule even when nothing about the timing changed", async () => {
    const dtstart = wall(10 * MIN)
    const s = await seedSchedule({ rrule: "FREQ=DAILY", dtstart })
    // Marked completed by mistake: an edit brings it back.
    await db.updateTable("schedules").set({ completed: true }).where("schedule_id", "=", s.schedule_id).execute()
    await editSchedule(s.user_id, { ...spec(s, dtstart), schedule_id: s.schedule_id, title: "renamed" })
    expect((await scheduleOf(s)).completed).toBe(false)
    expect(await runsOf(s)).toHaveLength(1)
    expect(await handed()).toHaveLength(1)
})

test("pausing drops the pending runs only and hands nothing over", async () => {
    const s = await seedSchedule({ rrule: "FREQ=DAILY", dtstart: wall(-2 * 24 * H) })
    const done = await finishedRun(s, new Date(Date.now() - 24 * H), "failed")
    const pending = await seedRun(s, new Date(Date.now() + 5 * MIN))
    await setScheduleActive(s.user_id, { schedule_id: s.schedule_id, active: false })
    expect((await scheduleOf(s)).active).toBe(false)
    expect(await runOf(pending)).toBeUndefined()
    expect(await runOf(done)).toBeDefined()
    expect(await handed()).toEqual([])
})

test("resuming plans from now and hands the run over; nothing missed while paused is sent", async () => {
    // Daily at a time 10 minutes from now; yesterday's occurrence passed while paused.
    const s = await seedSchedule({ rrule: "FREQ=DAILY", dtstart: wall(-3 * 24 * H + 10 * MIN) })
    await setScheduleActive(s.user_id, { schedule_id: s.schedule_id, active: false })
    const resumed = await setScheduleActive(s.user_id, { schedule_id: s.schedule_id, active: true })
    const runs = await runsOf(s)
    expect(runs).toHaveLength(1)
    expect(runs[0]!.at.getTime()).toBeGreaterThan(Date.now())
    expect(runs[0]!.at.getTime()).toBeLessThan(Date.now() + 11 * MIN)
    expect(await handed()).toEqual([{ run_id: runs[0]!.run_at_id, device_id: s.device_id, at: runs[0]!.at }])
    expect(resumed.next_run).toEqual(runs[0]!.at)
})

test("resuming a schedule that is not paused changes nothing: its due run stays and nothing is handed over", async () => {
    const s = await seedSchedule({ rrule: "FREQ=DAILY", dtstart: wall(-2 * 24 * H) })
    const due = await seedRun(s, new Date(Date.now() - MIN))
    const resumed = await setScheduleActive(s.user_id, { schedule_id: s.schedule_id, active: true })
    expect(resumed.active).toBe(true)
    expect((await runsOf(s)).map((r) => r.run_at_id)).toEqual([due])
    expect(await handed()).toEqual([])
})

test("resuming a schedule that is not paused still refuses an unpaired device, as before", async () => {
    const s = await seedSchedule({ rrule: "FREQ=DAILY", dtstart: wall(-2 * 24 * H) })
    const due = await seedRun(s, new Date(Date.now() - MIN))
    await db.updateTable("devices").set({ paired: false }).where("device_id", "=", s.device_id).execute()
    await expect(setScheduleActive(s.user_id, { schedule_id: s.schedule_id, active: true })).rejects.toThrow("not paired")
    expect((await runsOf(s)).map((r) => r.run_at_id)).toEqual([due])
})

test("resuming a one-time schedule whose time has passed finishes it without a run", async () => {
    const s = await seedSchedule({ dtstart: wall(-2 * H) })
    await setScheduleActive(s.user_id, { schedule_id: s.schedule_id, active: false })
    await setScheduleActive(s.user_id, { schedule_id: s.schedule_id, active: true })
    expect(await runsOf(s)).toEqual([])
    expect((await scheduleOf(s)).completed).toBe(true)
    expect(await handed()).toEqual([])
})

test("deleting a schedule deletes its runs; the results and the balance stay", async () => {
    const s = await seedSchedule({ rrule: "FREQ=DAILY", dtstart: wall(-2 * 24 * H) })
    const done = await finishedRun(s, new Date(Date.now() - 24 * H))
    const pending = await seedRun(s, new Date(Date.now() + 5 * MIN))
    const balance = await getBalance(s.user_id)
    await deleteSchedule(s.user_id, { schedule_id: s.schedule_id })
    expect(await runOf(done)).toBeUndefined()
    expect(await runOf(pending)).toBeUndefined()
    expect(await sentOf(done)).toEqual({ status: "sent" })
    expect(await getBalance(s.user_id)).toBe(balance)
})

for (const [what, remove] of [
    ["contact", (s: Schedule) => deleteContact(s.user_id, { contact_id: s.contact_id })],
    ["device", async (s: Schedule) => expect((await app.request(`/dash/devices/${s.device_id}`, { method: "DELETE", headers: { cookie: cookieFor(s.user_id) } })).status).toBe(200)],
] as const)
    test(`deleting a ${what} deletes its schedules and runs, one-time ones too; the results and the balance stay`, async () => {
        const s = await seedSchedule({ rrule: "FREQ=DAILY", dtstart: wall(-2 * 24 * H) })
        const done = await finishedRun(s, new Date(Date.now() - 24 * H))
        const pending = await seedRun(s, new Date(Date.now() + 5 * MIN))
        const { run_id } = await sendMessage(s.user_id, { device_id: s.device_id, contact_id: s.contact_id, message: "now" })
        const balance = await getBalance(s.user_id)
        await remove(s)
        expect(await db.selectFrom("schedules").select("schedule_id").where("schedule_id", "=", s.schedule_id).executeTakeFirst()).toBeUndefined()
        for (const id of [done, pending, run_id]) expect(await runOf(id)).toBeUndefined()
        expect(await sentOf(done)).toEqual({ status: "sent" })
        expect(await getBalance(s.user_id)).toBe(balance)
    })

test("changing the time zone only saves it: pending runs keep their time and nothing is handed over", async () => {
    const s = await seedSchedule({ rrule: "FREQ=DAILY", dtstart: wall(-2 * 24 * H) })
    const at = new Date(Date.now() + 5 * MIN)
    const pending = await seedRun(s, at)
    await setTimezone(s.user_id, { timezone: "Asia/Tokyo" })
    expect((await runOf(pending))!.at).toEqual(at)
    expect(await runsOf(s)).toHaveLength(1)
    expect(await handed()).toEqual([])
})

test("new credits resume nothing", async () => {
    const s = await seedSchedule({ rrule: "FREQ=DAILY", dtstart: wall(10 * MIN) })
    await pauseAll(s.user_id)
    await grantCredits(s.user_id, 10)
    expect((await scheduleOf(s)).active).toBe(false)
    expect(await runsOf(s)).toEqual([])
    expect(await handed()).toEqual([])
})

test("a one-time message is a run due now, handed to the worker at once", async () => {
    const s = await seedSchedule()
    const before = Date.now()
    const out = await sendMessage(s.user_id, { device_id: s.device_id, contact_id: s.contact_id, message: "hello" })
    const run = (await runOf(out.run_id))!
    expect(run).toMatchObject({ user_id: s.user_id, schedule_id: null, device_id: s.device_id, contact_id: s.contact_id, body: "hello", media: null })
    expect(run.at.getTime()).toBeGreaterThanOrEqual(before - 1000)
    expect(run.at.getTime()).toBeLessThanOrEqual(Date.now() + 1000)
    expect(await handed()).toEqual([{ run_id: out.run_id, device_id: s.device_id, at: run.at }])
})

test("one-time messages accepted before the daily limit are refused at send time once it is reached, then sending is refused", async () => {
    const s = await seedSchedule()
    await grantCredits(s.user_id, 200)
    await spendCredits(s.user_id, BASE.daily_messages - 1)
    const send = () => sendMessage(s.user_id, { device_id: s.device_id, contact_id: s.contact_id, message: "now" })
    const first = await send()
    const second = await send()
    const run = (await shouldSend(first.run_id))!
    expect(run).not.toBeNull()
    await recordResult(run, { status: "sent", recipient_name: "Ann Lee", recipient_phone: "1", body: "now" })
    expect(await shouldSend(second.run_id)).toBeNull()
    expect(await db.selectFrom("sent").select(["status", "error"]).where("run_at_id", "=", second.run_id).executeTakeFirst()).toEqual({ status: "failed", error: `limit reached: messages per 24 hours (${BASE.daily_messages})` })
    await expect(send()).rejects.toMatchObject({ resource: "daily_messages" })
})

test("a refused one-time message leaves no run and hands nothing over", async () => {
    const s = await seedSchedule({ paired: false })
    await expect(sendMessage(s.user_id, { device_id: s.device_id, contact_id: s.contact_id, message: "hello" })).rejects.toThrow("not paired")
    expect(await db.selectFrom("run_at").select("run_at_id").where("user_id", "=", s.user_id).execute()).toEqual([])
    expect(await handed()).toEqual([])
})

test("the listed next send is the earliest pending run, not one with a result nor one too late to send", async () => {
    const s = await seedSchedule({ rrule: "FREQ=DAILY", dtstart: wall(-2 * 24 * H) })
    await finishedRun(s, new Date(Date.now() - 10 * MIN))
    await seedRun(s, new Date(Date.now() - RUN_LATE_MS - MIN))
    const next = new Date(Date.now() + 3 * H)
    await seedRun(s, next)
    await seedRun(s, new Date(Date.now() + 27 * H))
    const [listed] = await listSchedules(s.user_id)
    expect(listed!.next_run).toEqual(next)
})

test("another user's schedule cannot be paused, resumed or edited, and its runs stay", async () => {
    const s = await seedSchedule({ rrule: "FREQ=DAILY", dtstart: wall(-2 * 24 * H) })
    const pending = await seedRun(s, new Date(Date.now() + 5 * MIN))
    const other = await makeUser()
    for (const active of [false, true]) await expect(setScheduleActive(other.user_id, { schedule_id: s.schedule_id, active })).rejects.toBeInstanceOf(NotFoundError)
    await expect(editSchedule(other.user_id, { ...spec(s, wall(15 * MIN)), schedule_id: s.schedule_id })).rejects.toBeInstanceOf(NotFoundError)
    expect(await runOf(pending)).toBeDefined()
    expect((await scheduleOf(s)).active).toBe(true)
})

test("a time zone change tells open dashboards to reload the user and the schedules", async () => {
    const s = await seedSchedule()
    const pings: string[][] = []
    setPushSpy((id, stores) => void (id === s.user_id && pings.push(stores)))
    try {
        await setTimezone(s.user_id, { timezone: "Asia/Tokyo" })
    } finally {
        setPushSpy(null)
    }
    expect(pings).toEqual([["me", "schedules"]])
})
