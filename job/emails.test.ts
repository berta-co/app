import { afterEach, beforeEach, expect, setDefaultTimeout, spyOn, test, type Mock } from "bun:test"
import { db } from "../db"
import { notifyRunway } from "../src/credits"
import { markDeviceLoggedOut } from "../src/device-alerts"
import type { EmailInput } from "../src/email"
import { EMAIL_CLAIM_MS, EMAIL_TRIES } from "../src/limits"
import { Notification, claimNotification } from "../src/notifications"
import { pauseAll } from "../src/pause"
import { shouldSend } from "../src/should-send"
import { seedRun, seedSchedule } from "../src/test-seed"
import { makeUser, spendCredits, untagged } from "../src/test-util"
import { makeProcessRun } from "../worker/process-run"
import { sendPendingEmails } from "./emails"

setDefaultTimeout(60_000)

/** What a failing mail logs is expected here: kept out of the test output. */
let logged: Mock<typeof console.error>
beforeEach(() => void (logged = spyOn(console, "error").mockImplementation(() => {})))
afterEach(() => logged.mockRestore())

const rows = (user_id: number) => db.selectFrom("notifications").selectAll().where("user_id", "=", user_id).orderBy("notification_id").execute()
const emailOf = async (user_id: number) => (await db.selectFrom("users").select("email").where("user_id", "=", user_id).executeTakeFirstOrThrow()).email
/** Runs the job and returns what it sent to one user (the run covers every test's pending rows). */
const run = async (user_id: number, now = new Date(), fail = false) => {
    const to = await emailOf(user_id)
    const got: EmailInput[] = []
    await sendPendingEmails(now, {
        pauseMs: 0,
        send: async (e) => {
            if (e.to !== to) return
            if (fail) throw new Error("mail down")
            got.push(e)
        },
    })
    return got
}
/** A user with one email waiting. */
const waiting = async () => {
    const s = await seedSchedule()
    await pauseAll(s.user_id)
    return { s }
}

test("a logout leaves one pending row, which the job sends once", async () => {
    const s = await seedSchedule()
    await db.updateTable("users").set({ lang: "he" }).where("user_id", "=", s.user_id).execute()
    await markDeviceLoggedOut(s.device_id)
    await markDeviceLoggedOut(s.device_id)
    expect(await rows(s.user_id)).toMatchObject([{ type: Notification.DeviceLoggedOut, sent_at: null, tries: 0, data: { device_id: s.device_id, name: "d" } }])
    const got = await run(s.user_id)
    expect(got).toHaveLength(1)
    expect(untagged(got[0]!).text).toContain("https://berta.co/he/dash#setup")
    expect(await run(s.user_id)).toEqual([])
    expect((await rows(s.user_id))[0]!.sent_at).not.toBeNull()
})

test("running out of credits leaves one pending row, which the job sends once", async () => {
    const s = await seedSchedule()
    await spendCredits(s.user_id, 1000)
    await pauseAll(s.user_id)
    await pauseAll(s.user_id)
    expect(await rows(s.user_id)).toMatchObject([{ type: Notification.OutOfCredits, sent_at: null, data: {} }])
    expect(await run(s.user_id)).toHaveLength(1)
    expect(await run(s.user_id)).toEqual([])
})

test("a run with no credits records it too", async () => {
    const s = await seedSchedule()
    const run_id = await seedRun(s, new Date())
    await spendCredits(s.user_id, 1000)
    expect(await shouldSend(run_id)).toBeNull()
    expect((await rows(s.user_id)).map((r) => r.type)).toEqual([Notification.OutOfCredits])
})

test("a send records no runway alert: the credit alerts job does", async () => {
    const s = await seedSchedule()
    const run_id = await seedRun(s, new Date())
    await spendCredits(s.user_id, 40)
    await makeProcessRun({ connect: async () => {}, send: async () => "WA" })(run_id)
    expect(await db.selectFrom("sent").select("status").where("run_at_id", "=", run_id).execute()).toEqual([{ status: "sent" }])
    expect(await rows(s.user_id)).toEqual([])
    await notifyRunway(s.user_id)
    expect((await rows(s.user_id)).length).toBeGreaterThan(0)
    expect(await run(s.user_id)).toEqual([]) // rows without data are not the job's
})

test("a schedule-paused email the previous release left waiting is not sent", async () => {
    const u = await makeUser()
    await claimNotification(u.user_id, Notification.SchedulePaused, { data: { title: "t", error: "x" } })
    expect(await run(u.user_id)).toEqual([])
    expect(await rows(u.user_id)).toMatchObject([{ sent_at: null, tries: 0 }])
})

test("a failed email is retried, and given up after EMAIL_TRIES", async () => {
    const { s } = await waiting()
    let now = new Date()
    for (let i = 0; i < EMAIL_TRIES; i++) {
        await run(s.user_id, now, true)
        now = new Date(now.getTime() + EMAIL_CLAIM_MS + 1000)
    }
    expect((await rows(s.user_id))[0]).toMatchObject({ sent_at: null, tries: EMAIL_TRIES })
    expect(await run(s.user_id, now)).toEqual([])
})

test("a claim is respected while fresh and retried once it expired", async () => {
    const { s } = await waiting()
    const now = new Date()
    await db.updateTable("notifications").set({ claimed_at: now, tries: 1 }).where("user_id", "=", s.user_id).execute()
    expect(await run(s.user_id, new Date(now.getTime() + EMAIL_CLAIM_MS - 1000))).toEqual([])
    expect(await run(s.user_id, new Date(now.getTime() + EMAIL_CLAIM_MS + 1000))).toHaveLength(1)
})

test("a logout email is dropped when the device was paired again", async () => {
    const s = await seedSchedule()
    await markDeviceLoggedOut(s.device_id)
    await db.updateTable("devices").set({ paired: true }).where("device_id", "=", s.device_id).execute()
    expect(await run(s.user_id)).toEqual([])
    expect(await rows(s.user_id)).toEqual([])
})

test("rows written by the previous release are never sent again", async () => {
    const u = await makeUser()
    for (const type of [Notification.DeviceLoggedOut, Notification.OutOfCredits, Notification.SchedulePaused]) await claimNotification(u.user_id, type)
    expect(await run(u.user_id)).toEqual([])
})

test("two runs at once send an email once", async () => {
    const { s } = await waiting()
    const [a, b] = await Promise.all([run(s.user_id), run(s.user_id)])
    expect(a.length + b.length).toBe(1)
})
