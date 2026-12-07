import { afterAll, beforeAll, beforeEach, expect, spyOn, test } from "bun:test"
import { db } from "../db"
import { resetDiscord, setDiscord } from "./discord"
import { planAll, planSchedule } from "./planning"
import { setPushSpy } from "./push"
import { dropPending } from "./runs"
import { seedRun, seedSchedule } from "./test-seed"
import { failWrites } from "./test-util"

type Schedule = Awaited<ReturnType<typeof seedSchedule>>

const H = 3600_000
const daily = { rrule: "FREQ=DAILY", dtstart: "2020-01-01T09:00:00" }
const finished = { rrule: "FREQ=DAILY;COUNT=1", dtstart: "2020-01-01T09:00:00" }

const plan = (s: Schedule, now?: Date) => db.transaction().execute((trx) => planSchedule(trx, s.user_id, s.schedule_id, now))
const drop = (user_id: number, scheduleIds: number[]) => db.transaction().execute((trx) => dropPending(trx, user_id, scheduleIds))
const scheduleOf = (s: Schedule) => db.selectFrom("schedules").selectAll().where("schedule_id", "=", s.schedule_id).executeTakeFirstOrThrow()
const runsOf = (s: Schedule) => db.selectFrom("run_at").selectAll().where("schedule_id", "=", s.schedule_id).orderBy("at").execute()
const setSchedule = (s: Schedule, values: { active?: boolean; completed?: boolean }) => db.updateTable("schedules").set(values).where("schedule_id", "=", s.schedule_id).execute()

// Alerts go to Discord; here to a list.
let alerts: string[] = []
let pushes: [number, string[]][] = []
const savedUrl = process.env.DISCORD_WEBHOOK_URL
beforeAll(() => {
    process.env.DISCORD_WEBHOOK_URL = "https://discord.test/api/webhooks/1/abc"
    setDiscord((async (_url: string, init: RequestInit) => {
        alerts.push(JSON.parse(String(init.body)).content)
        return new Response(null, { status: 204 })
    }) as unknown as typeof fetch)
    setPushSpy((user_id, stores) => void pushes.push([user_id, stores]))
})
beforeEach(() => {
    alerts = []
    pushes = []
    resetDiscord()
})
afterAll(() => {
    setPushSpy(null)
    setDiscord(null)
    if (savedUrl === undefined) delete process.env.DISCORD_WEBHOOK_URL
    else process.env.DISCORD_WEBHOOK_URL = savedUrl
})
const alertsFor = (s: Schedule) => alerts.filter((a) => a.includes(`schedule #${s.schedule_id} `))
// Only the schedule pings: making a user pings for its credits, possibly after the test has started.
const pushesFor = (s: Schedule) => pushes.filter(([user_id, stores]) => user_id === s.user_id && stores.includes("schedules"))

// ---------------------------------------------------------------------------
// planSchedule
// ---------------------------------------------------------------------------

test("inserts the next future run, once", async () => {
    const s = await seedSchedule(daily)
    const run = (await plan(s))!
    expect(run.at.getTime()).toBeGreaterThan(Date.now())
    expect(await plan(s)).toBeNull()
    const rows = await runsOf(s)
    expect(rows).toHaveLength(1)
    expect(run).toEqual({ run_id: rows[0]!.run_at_id, device_id: s.device_id, at: rows[0]!.at })
    expect(rows[0]).toMatchObject({ user_id: s.user_id, device_id: null, contact_id: null, body: null })
})

test("the time is the local one in the user's timezone, at or after now", async () => {
    const s = await seedSchedule(daily)
    await db.updateTable("users").set({ timezone: "Asia/Tokyo" }).where("user_id", "=", s.user_id).execute()
    // 09:00 in Tokyo is 00:00 UTC.
    const run = await plan(s, new Date("2030-05-10T00:00:00Z"))
    expect(run!.at.toISOString()).toBe("2030-05-10T00:00:00.000Z")
})

const inNewYork = async (s: Schedule) => void (await db.updateTable("users").set({ timezone: "America/New_York" }).where("user_id", "=", s.user_id).execute())

test("clocks going back: the first pass of a repeated time is not planned once it is over", async () => {
    const s = await seedSchedule({ rrule: "FREQ=DAILY", dtstart: "2030-01-01T01:45:00" })
    await inNewYork(s)
    // The second 01:30 of 3 November; the first 01:45 (05:45Z) was 45 minutes ago.
    const run = await plan(s, new Date("2030-11-03T06:30:00Z"))
    expect(run!.at.toISOString()).toBe("2030-11-04T06:45:00.000Z")
})

test("clocks going forward: a skipped hour does not hide the occurrence after it", async () => {
    const s = await seedSchedule({ rrule: "FREQ=HOURLY", dtstart: "2030-03-09T00:00:00" })
    await inNewYork(s)
    // 01:00 on 10 March has its run. 02:00 does not exist and falls on the same instant.
    await seedRun(s, new Date("2030-03-10T06:00:00Z"))
    const run = await plan(s, new Date("2030-03-10T06:05:00Z"))
    expect(run!.at.toISOString()).toBe("2030-03-10T07:00:00.000Z")
})

test("a past run does not block the next one", async () => {
    const s = await seedSchedule(daily)
    await seedRun(s, new Date(Date.now() - 2 * H))
    expect(await plan(s)).not.toBeNull()
    expect(await runsOf(s)).toHaveLength(2)
})

test("a run already at the calculated time is not inserted again", async () => {
    const s = await seedSchedule(daily)
    const now = new Date("2030-05-10T09:00:00Z")
    await db.updateTable("users").set({ timezone: "UTC" }).where("user_id", "=", s.user_id).execute()
    await seedRun(s, now)
    expect(await plan(s, now)).toBeNull()
    expect(await runsOf(s)).toHaveLength(1)
    expect((await scheduleOf(s)).completed).toBe(false)
})

test("a finished rule is marked completed", async () => {
    const s = await seedSchedule(finished)
    expect(await plan(s)).toBeNull()
    expect((await scheduleOf(s)).completed).toBe(true)
    expect(alertsFor(s)).toEqual([])
})

for (const [what, rrule, reason] of [
    ["does not parse", "FREQ=DAILY;BYMONTH=13", "BYMONTH"],
    ["never matches", "FREQ=DAILY;BYMONTH=2;BYMONTHDAY=30", "no date"],
] as const)
    test(`a rule that ${what} is marked completed, with an alert`, async () => {
        const s = await seedSchedule({ ...daily, rrule })
        expect(await plan(s)).toBeNull()
        expect((await scheduleOf(s)).completed).toBe(true)
        expect(await runsOf(s)).toEqual([])
        expect(alertsFor(s)).toHaveLength(1)
        expect(alertsFor(s)[0]).toContain(reason)
        expect(alertsFor(s)[0]).toContain(`user #${s.user_id}`)
        expect(alertsFor(s)[0]).toContain(rrule)
    })

test.each(["paused", "unpaired", "completed", "opted out"] as const)("plans nothing when %s", async (state) => {
    const s = await seedSchedule({ ...daily, paired: state !== "unpaired" })
    if (state === "paused") await setSchedule(s, { active: false })
    if (state === "completed") await setSchedule(s, { completed: true })
    if (state === "opted out") {
        const { phone } = await db.selectFrom("contacts").select("phone").where("contact_id", "=", s.contact_id).executeTakeFirstOrThrow()
        await db.insertInto("removals").values({ user_id: s.user_id, sender_phone: null, phone }).execute()
    }
    expect(await plan(s)).toBeNull()
    expect(await runsOf(s)).toEqual([])
    expect((await scheduleOf(s)).completed).toBe(state === "completed")
})

test("plans nothing for a schedule that is gone or another user's", async () => {
    const s = await seedSchedule(daily)
    const other = await seedSchedule(daily)
    expect(await plan({ ...s, user_id: other.user_id })).toBeNull()
    expect(await runsOf(s)).toEqual([])
    await db.deleteFrom("schedules").where("schedule_id", "=", s.schedule_id).execute()
    expect(await plan(s)).toBeNull()
})

test("two planners at once insert one run", async () => {
    const s = await seedSchedule(daily)
    // The same clock, so both calculate the same occurrence.
    const now = Date.now()
    const runs = await Promise.all([plan(s, new Date(now)), plan(s, new Date(now))])
    expect(runs.filter(Boolean)).toHaveLength(1)
    expect(await runsOf(s)).toHaveLength(1)
})

test("a planner waiting for a change sees it", async () => {
    const s = await seedSchedule(daily)
    let waiting!: ReturnType<typeof plan>
    await db.transaction().execute(async (trx) => {
        await trx.updateTable("schedules").set({ active: false }).where("schedule_id", "=", s.schedule_id).execute()
        waiting = plan(s)
        await Bun.sleep(100)
    })
    expect(await waiting).toBeNull()
    expect(await runsOf(s)).toEqual([])
})

test("a planner waiting for another one sees its run", async () => {
    const s = await seedSchedule(daily)
    const first = new Date("2030-05-10T00:00:00Z")
    let waiting!: ReturnType<typeof plan>
    await db.transaction().execute(async (trx) => {
        expect(await planSchedule(trx, s.user_id, s.schedule_id, first)).not.toBeNull()
        // A day later: without seeing the run above it would insert a second, different one.
        waiting = plan(s, new Date(first.getTime() - 48 * H))
        await Bun.sleep(100)
    })
    expect(await waiting).toBeNull()
    expect(await runsOf(s)).toHaveLength(1)
})

// ---------------------------------------------------------------------------
// planAll
// ---------------------------------------------------------------------------

test("planAll plans the candidates, returns their runs and pings the changed users once", async () => {
    const a = await seedSchedule(daily)
    const second = await seedSchedule({ ...daily, user_id: a.user_id })
    const done = await seedSchedule(finished)
    const idle = await seedSchedule(daily)
    await seedRun(idle, new Date(Date.now() + H))
    const paused = await seedSchedule(daily)
    await setSchedule(paused, { active: false })

    const runs = await planAll()

    for (const s of [a, second]) {
        const [row] = await runsOf(s)
        expect(runs).toContainEqual({ run_id: row!.run_at_id, device_id: s.device_id, at: row!.at })
        expect(pushesFor(s)).toEqual([[a.user_id, ["schedules"]]])
    }
    expect((await scheduleOf(done)).completed).toBe(true)
    expect(pushesFor(done)).toEqual([[done.user_id, ["schedules"]]])
    for (const s of [idle, paused]) {
        expect(runs.map((r) => r.device_id)).not.toContain(s.device_id)
        expect(pushesFor(s)).toEqual([])
    }
    expect(await runsOf(idle)).toHaveLength(1)
    expect(await runsOf(paused)).toEqual([])
})

test("planAll can be limited to a user or a device", async () => {
    const a = await seedSchedule(daily)
    const sameUser = await seedSchedule({ ...daily, user_id: a.user_id })
    const other = await seedSchedule(daily)

    expect((await planAll(new Date(), { deviceId: a.device_id })).map((r) => r.device_id)).toEqual([a.device_id])
    expect(await runsOf(sameUser)).toEqual([])

    expect((await planAll(new Date(), { userId: a.user_id })).map((r) => r.device_id)).toEqual([sameUser.device_id])
    expect(await runsOf(other)).toEqual([])
})

test("one failing schedule does not stop planAll", async () => {
    const a = await seedSchedule(finished)
    const b = await seedSchedule(daily)
    const restore = await failWrites("schedules", a.user_id, "update")
    const logged = spyOn(console, "error").mockImplementation(() => {})
    try {
        const runs = await planAll()
        expect(runs.map((r) => r.device_id)).toContain(b.device_id)
        expect(logged).toHaveBeenCalledWith(`planner: schedule ${a.schedule_id} failed:`, expect.anything())
    } finally {
        logged.mockRestore()
        await restore()
    }
    expect(await runsOf(b)).toHaveLength(1)
    expect((await scheduleOf(a)).completed).toBe(false)
    expect(pushesFor(a)).toEqual([])
    expect(alerts.some((x) => x.includes(`planner, schedule #${a.schedule_id}`))).toBe(true)
})

// ---------------------------------------------------------------------------
// dropPending
// ---------------------------------------------------------------------------

test("dropPending deletes the runs without a result of the given schedules only", async () => {
    const s = await seedSchedule(daily)
    const kept = await seedSchedule({ ...daily, user_id: s.user_id })
    const done = await seedRun(s, new Date(Date.now() - H))
    await db.insertInto("sent").values({ run_at_id: done, user_id: s.user_id, status: "missed" }).execute()
    await seedRun(s, new Date())
    await seedRun(s, new Date(Date.now() + H))
    await seedRun(kept, new Date(Date.now() + H))

    await drop(s.user_id, [])
    expect(await runsOf(s)).toHaveLength(3)
    await drop(s.user_id, [s.schedule_id])
    expect((await runsOf(s)).map((r) => r.run_at_id)).toEqual([done])
    expect(await runsOf(kept)).toHaveLength(1)
})

test("dropPending leaves another user's runs", async () => {
    const s = await seedSchedule(daily)
    const other = await seedSchedule(daily)
    await seedRun(s, new Date(Date.now() + H))
    await drop(other.user_id, [s.schedule_id])
    expect(await runsOf(s)).toHaveLength(1)
})

test("dropPending keeps a run whose result is being written", async () => {
    const s = await seedSchedule(daily)
    const run_at_id = await seedRun(s, new Date())
    let waiting!: Promise<void>
    await db.transaction().execute(async (trx) => {
        await trx.insertInto("sent").values({ run_at_id, user_id: s.user_id, status: "sent" }).execute()
        await trx.updateTable("run_at").set({ body: "Hi" }).where("run_at_id", "=", run_at_id).execute()
        waiting = drop(s.user_id, [s.schedule_id])
        await Bun.sleep(100)
    })
    await waiting
    expect(await runsOf(s)).toHaveLength(1)
})
