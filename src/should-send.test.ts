import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test"
import { db } from "../db"
import { grantCredits } from "./credits"
import { MESSAGE_FOOTER } from "./footer"
import { RUN_LATE_MS } from "./limits"
import { Notification } from "./notifications"
import { pauseAll } from "./pause"
import { planSchedule } from "./planning"
import { setPushSpy } from "./push"
import { setLimits } from "./quota"
import { OPTED_OUT_ERROR, removalUrl, withRemovalLink } from "./removals"
import { dropPending } from "./runs"
import { resolve, shouldSend } from "./should-send"
import { seedOneTime, seedRun, seedSchedule } from "./test-seed"

type Schedule = Awaited<ReturnType<typeof seedSchedule>>

const MIN = 60_000
const daily = { rrule: "FREQ=DAILY", dtstart: "2020-01-01T09:00:00" }

let pushes: [number, string[]][] = []
beforeAll(() => setPushSpy((user_id, stores) => void pushes.push([user_id, stores])))
beforeEach(() => void (pushes = []))
afterAll(() => setPushSpy(null))

const plan = (s: Schedule) => db.transaction().execute((trx) => planSchedule(trx, s.user_id, s.schedule_id))
const runOf = (run_at_id: number) => db.selectFrom("run_at").selectAll().where("run_at_id", "=", run_at_id).executeTakeFirst()
const resultsOf = (user_id: number) => db.selectFrom("sent").select(["run_at_id", "status", "error"]).where("user_id", "=", user_id).execute()
const scheduleOf = (s: Schedule) => db.selectFrom("schedules").selectAll().where("schedule_id", "=", s.schedule_id).executeTakeFirstOrThrow()
const setSchedule = (s: Schedule, values: { active?: boolean; completed?: boolean; removal_link?: boolean }) => db.updateTable("schedules").set(values).where("schedule_id", "=", s.schedule_id).execute()
const unpair = (s: Schedule) => db.updateTable("devices").set({ paired: false }).where("device_id", "=", s.device_id).execute()
const takeCredits = (user_id: number) => db.deleteFrom("credit_packs").where("user_id", "=", user_id).execute()
const emailsOf = (user_id: number) => db.selectFrom("notifications").select(["type", "data", "sent_at"]).where("user_id", "=", user_id).where("type", "=", Notification.OutOfCredits).execute()
const phoneOf = async (s: Schedule) => (await db.selectFrom("contacts").select("phone").where("contact_id", "=", s.contact_id).executeTakeFirstOrThrow()).phone

/** A schedule with a pending run due now. */
async function due(opts: Parameters<typeof seedSchedule>[0] = {}) {
    const s = await seedSchedule(opts)
    const at = new Date()
    const run_id = await seedRun(s, at)
    return { s, run_id, at, run: { run_id, user_id: s.user_id, schedule_id: s.schedule_id, device_id: s.device_id, at } }
}

// ---------------------------------------------------------------------------
// shouldSend
// ---------------------------------------------------------------------------

test("a live run passes, up to an hour late, and nothing is written", async () => {
    const { s, run_id, at, run } = await due()
    expect(await shouldSend(run_id)).toEqual(run)
    expect(await shouldSend(run_id, new Date(at.getTime() + RUN_LATE_MS))).toEqual(run)
    expect(await resultsOf(s.user_id)).toEqual([])
})

type Due = Awaited<ReturnType<typeof due>>
const silent: [string, (d: Due) => Promise<unknown>][] = [
    ["deleted run", (d) => db.deleteFrom("run_at").where("run_at_id", "=", d.run_id).execute()],
    ["already sent", (d) => db.insertInto("sent").values({ run_at_id: d.run_id, user_id: d.s.user_id, status: "sent" }).execute()],
    ["missed", (d) => db.insertInto("sent").values({ run_at_id: d.run_id, user_id: d.s.user_id, status: "missed" }).execute()],
    ["61 min late", (d) => db.updateTable("run_at").set({ at: new Date(Date.now() - 61 * MIN) }).where("run_at_id", "=", d.run_id).execute()],
    ["paused schedule", (d) => setSchedule(d.s, { active: false })],
]

test.each(silent)("drops silently: %s", async (_name, change) => {
    const d = await due()
    // Neither of these is recorded or acted on for a run that is dropped anyway.
    await unpair(d.s)
    await takeCredits(d.s.user_id)
    await change(d)
    const before = await resultsOf(d.s.user_id)

    expect(await shouldSend(d.run_id)).toBeNull()

    expect(await resultsOf(d.s.user_id)).toEqual(before)
    expect(await emailsOf(d.s.user_id)).toEqual([])
})

test("records an unpaired device as failed", async () => {
    const { s, run_id } = await due()
    await unpair(s)
    expect(await shouldSend(run_id)).toBeNull()
    expect(await resultsOf(s.user_id)).toEqual([{ run_at_id: run_id, status: "failed", error: "device is not paired" }])
    // Its schedules are not paused.
    expect((await scheduleOf(s)).active).toBe(true)
})

test("no credits: records failed, pauses all schedules, claims one email", async () => {
    const { s, run_id } = await due()
    const other = await seedSchedule({ user_id: s.user_id, ...daily })
    const pending = (await plan(other))!
    const second = await seedOneTime(s)
    await takeCredits(s.user_id)

    expect(await shouldSend(run_id)).toBeNull()

    expect(await resultsOf(s.user_id)).toEqual([{ run_at_id: run_id, status: "failed", error: "out of credits" }])
    // Recorded before the pause, so the run it is about stays.
    expect(await runOf(run_id)).toBeDefined()
    expect((await scheduleOf(s)).active).toBe(false)
    expect((await scheduleOf(other)).active).toBe(false)
    expect(await runOf(pending.run_id)).toBeUndefined()

    // A one-time message stays, and fails the same way at its time.
    expect(await shouldSend(second)).toBeNull()
    expect(await resultsOf(s.user_id)).toContainEqual({ run_at_id: second, status: "failed", error: "out of credits" })
    expect(await emailsOf(s.user_id)).toEqual([{ type: Notification.OutOfCredits, data: {}, sent_at: null }])
})

test("over the daily limit: records failed and keeps the schedules active", async () => {
    const { s, run_id } = await due()
    const other = await seedSchedule({ user_id: s.user_id, ...daily })
    const pending = (await plan(other))!
    await setLimits(s.user_id, { daily_messages: 0 })

    expect(await shouldSend(run_id)).toBeNull()

    expect(await resultsOf(s.user_id)).toEqual([{ run_at_id: run_id, status: "failed", error: `limit reached: messages per 24 hours (0)` }])
    expect((await scheduleOf(s)).active).toBe(true)
    expect((await scheduleOf(other)).active).toBe(true)
    expect(await runOf(pending.run_id)).toBeDefined()
    expect(await emailsOf(s.user_id)).toEqual([])
})

test("the daily limit counts the runs sent", async () => {
    const { s, run_id } = await due()
    await setLimits(s.user_id, { daily_messages: 1 })
    const earlier = await seedRun(s, new Date(Date.now() - 5 * MIN))
    expect(await shouldSend(run_id)).not.toBeNull()
    await db.insertInto("sent").values({ run_at_id: earlier, user_id: s.user_id, status: "sent" }).execute()
    expect(await shouldSend(run_id)).toBeNull()
})

test("a one-time run ignores paused schedules", async () => {
    const s = await seedSchedule()
    await setSchedule(s, { active: false })
    const at = new Date()
    const run_id = await seedOneTime(s, { at })
    expect(await shouldSend(run_id)).toEqual({ run_id, user_id: s.user_id, schedule_id: null, device_id: s.device_id, at })

    await unpair(s)
    expect(await shouldSend(run_id)).toBeNull()
    expect(await resultsOf(s.user_id)).toEqual([{ run_at_id: run_id, status: "failed", error: "device is not paired" }])
})

test("an edited schedule: the old run id is dropped, the new one passes", async () => {
    const s = await seedSchedule(daily)
    const old = (await plan(s))!
    const edited = (await db.transaction().execute(async (trx) => {
        await trx.updateTable("schedules").set({ dtstart: "2020-01-01T10:00:00" }).where("schedule_id", "=", s.schedule_id).execute()
        await dropPending(trx, s.user_id, [s.schedule_id])
        return planSchedule(trx, s.user_id, s.schedule_id)
    }))!

    expect(await shouldSend(old.run_id, old.at)).toBeNull()
    expect(await shouldSend(edited.run_id, edited.at)).toMatchObject({ run_id: edited.run_id, at: edited.at })
    expect(await resultsOf(s.user_id)).toEqual([])
})

// ---------------------------------------------------------------------------
// resolve
// ---------------------------------------------------------------------------

test("resolve renders the current template with link and footer", async () => {
    const s = await seedSchedule(daily)
    await setSchedule(s, { removal_link: true })
    await db.updateTable("devices").set({ phone_number: "972500000001" }).where("device_id", "=", s.device_id).execute()
    await plan(s)
    const run_id = await seedRun(s, new Date())
    const run = (await shouldSend(run_id))!
    await db.updateTable("templates").set({ body: "Shalom {{name}}", lang: "he" }).where("template_id", "=", s.template_id).execute()
    const phone = await phoneOf(s)
    const link = removalUrl({ user_id: s.user_id, sender_phone: "972500000001", phone })
    const linked = withRemovalLink("Shalom Ann Lee", link, "he")

    expect(await resolve(run)).toEqual({ to: phone, recipient_name: "Ann Lee", text: `${linked}\n\n${MESSAGE_FOOTER}` })

    // After a purchase there is no footer.
    await db.insertInto("payments").values({ payment_id: `pay_${crypto.randomUUID()}`, user_id: s.user_id, product_id: "p" }).execute()
    expect((await resolve(run))!.text).toBe(linked)
    expect(await resultsOf(s.user_id)).toEqual([])
})

test("resolve sends to the contact as it is now, also for a one-time message", async () => {
    const { s, run } = await due()
    const oneTime = (await shouldSend(await seedOneTime(s)))!
    const phone = `8${Math.floor(Math.random() * 1e10)}`
    await db.updateTable("contacts").set({ first_name: "Dana", phone }).where("contact_id", "=", s.contact_id).execute()

    expect(await resolve(run)).toEqual({ to: phone, recipient_name: "Dana Lee", text: `Hi Dana\n\n${MESSAGE_FOOTER}` })
    expect(await resolve(oneTime)).toEqual({ to: phone, recipient_name: "Dana Lee", text: `Once\n\n${MESSAGE_FOOTER}` })
})

test("resolve gives the template's image", async () => {
    const { s, run } = await due()
    await db.insertInto("media").values({ user_id: s.user_id, template_id: s.template_id, hash: "abcdefgh12345678", type: "avif" }).execute()
    expect(await resolve(run)).toMatchObject({ text: `Hi Ann\n\n${MESSAGE_FOOTER}`, media: "abcdefgh12345678.avif" })
})

test("resolve takes a one-time message from its run: literal text, own image, no link", async () => {
    const s = await seedSchedule()
    const run_id = await seedOneTime(s, { body: "Once {{first_name}}", media: "ABCDEFGH12345678.png" })
    const run = (await shouldSend(run_id))!

    expect(await resolve(run)).toEqual({ to: await phoneOf(s), recipient_name: "Ann Lee", text: `Once {{first_name}}\n\n${MESSAGE_FOOTER}`, media: "ABCDEFGH12345678.png" })
    // The stored message stays as it was created: the result writes what was sent.
    expect((await runOf(run_id))!.body).toBe("Once {{first_name}}")
})

test.each([
    ["opted out", OPTED_OUT_ERROR, async (s: Schedule) => void (await db.insertInto("removals").values({ user_id: s.user_id, sender_phone: null, phone: await phoneOf(s) }).execute())],
    // A template that is only {{last_name}}, for a contact without one: not sent as just the footer or the link.
    [
        "blank",
        "the message is empty",
        async (s: Schedule) => {
            await setSchedule(s, { removal_link: true })
            await db.updateTable("contacts").set({ last_name: "" }).where("contact_id", "=", s.contact_id).execute()
            await db.updateTable("templates").set({ body: " {{last_name}} " }).where("template_id", "=", s.template_id).execute()
        },
    ],
])("resolve records failed: %s", async (_name, error, change) => {
    const { s, run_id, run } = await due()
    await change(s)

    expect(await resolve(run)).toBeNull()

    expect(await resultsOf(s.user_id)).toEqual([{ run_at_id: run_id, status: "failed", error }])
    expect(await runOf(run_id)).toMatchObject({ recipient_phone: await phoneOf(s), body: null })
    expect((await runOf(run_id))!.recipient_name).toStartWith("Ann")
    expect((await scheduleOf(s)).active).toBe(true)
})

test("resolve gives nothing for a run that is gone, and records nothing", async () => {
    const { s, run_id, run } = await due()
    await db.deleteFrom("run_at").where("run_at_id", "=", run_id).execute()
    expect(await resolve(run)).toBeNull()
    expect(await resultsOf(s.user_id)).toEqual([])
})

test("resolve reads only the user's own run", async () => {
    const { s, run } = await due()
    const stranger = await seedSchedule()
    expect(await resolve({ ...run, user_id: stranger.user_id })).toBeNull()
    expect(await resultsOf(s.user_id)).toEqual([])
    expect(await resultsOf(stranger.user_id)).toEqual([])
})

// ---------------------------------------------------------------------------
// pauseAll
// ---------------------------------------------------------------------------

test("pauseAll drops only the user's pending scheduled runs, also of completed schedules, and pings", async () => {
    const s = await seedSchedule(daily)
    const finished = await seedSchedule({ user_id: s.user_id })
    await setSchedule(finished, { completed: true })
    const stranger = await seedSchedule(daily)
    const pending = (await plan(s))!
    const last = await seedRun(finished, new Date())
    const done = await seedRun(s, new Date(Date.now() - 5 * MIN))
    await db.insertInto("sent").values({ run_at_id: done, user_id: s.user_id, status: "sent" }).execute()
    const oneTime = await seedOneTime(s)
    const theirs = (await plan(stranger))!
    pushes = []

    await pauseAll(s.user_id)

    expect(await scheduleOf(s)).toMatchObject({ active: false })
    expect((await scheduleOf(finished)).active).toBe(false)
    expect(await runOf(pending.run_id)).toBeUndefined()
    expect(await runOf(last)).toBeUndefined()
    expect(await runOf(done)).toBeDefined()
    expect(await runOf(oneTime)).toBeDefined()
    expect((await scheduleOf(stranger)).active).toBe(true)
    expect(await runOf(theirs.run_id)).toBeDefined()
    expect(pushes).toContainEqual([s.user_id, ["schedules"]])

    // New credits do not bring them back: that is up to the user.
    await grantCredits(s.user_id, 5)
    expect((await scheduleOf(s)).active).toBe(false)
})

test("pauseAll claims the email once", async () => {
    const s = await seedSchedule()
    await pauseAll(s.user_id)
    await pauseAll(s.user_id)
    expect(await emailsOf(s.user_id)).toHaveLength(1)
})

test("pauseAll waits for a resume in progress, then pauses that schedule too", async () => {
    const s = await seedSchedule(daily)
    await setSchedule(s, { active: false })
    let pausing!: Promise<void>
    let paused = false
    const run = await db.transaction().execute(async (trx) => {
        await trx.updateTable("schedules").set({ active: true }).where("schedule_id", "=", s.schedule_id).execute()
        const planned = await planSchedule(trx, s.user_id, s.schedule_id)
        pausing = pauseAll(s.user_id).then(() => void (paused = true))
        await Bun.sleep(100)
        expect(paused).toBe(false)
        return planned!
    })
    await pausing

    expect(await runOf(run.run_id)).toBeUndefined()
    expect((await scheduleOf(s)).active).toBe(false)
})

test("pauseAll also drops the run of a schedule committed while it waited for the lock", async () => {
    const s = await seedSchedule(daily)
    let pausing!: Promise<void>
    const added = await db.transaction().execute(async (trx) => {
        // Holds a row pauseAll locks, so its select waits, and commits a new schedule with a run meanwhile: the select does
        // not see that schedule (its snapshot is older), the update that follows does.
        await trx.selectFrom("schedules").select("schedule_id").where("schedule_id", "=", s.schedule_id).forUpdate().execute()
        const { schedule_id } = await trx
            .insertInto("schedules")
            .values({ user_id: s.user_id, device_id: s.device_id, contact_id: s.contact_id, template_id: s.template_id, ...daily })
            .returning("schedule_id")
            .executeTakeFirstOrThrow()
        const run = await trx.insertInto("run_at").values({ user_id: s.user_id, schedule_id, at: new Date(Date.now() + 5 * MIN) }).returning("run_at_id").executeTakeFirstOrThrow()
        pausing = pauseAll(s.user_id)
        await Bun.sleep(200)
        return { schedule_id, run_id: run.run_at_id }
    })
    await pausing

    expect((await scheduleOf({ ...s, schedule_id: added.schedule_id })).active).toBe(false)
    expect(await runOf(added.run_id)).toBeUndefined()
})
