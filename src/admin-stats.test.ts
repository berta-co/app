// The system numbers on the admin panel's home page. They count every account, so the tests compare before and after.
import { expect, test } from "bun:test"
import { db, type SentStatus } from "../db"
import { seedRun, seedSchedule } from "./test-seed"
import { getOnboardingFunnel, getSystemStats } from "./admin-stats"
import { OnboardingStep } from "./onboarding"
import app from "./app"
import { cookieFor, makeUser, spendCredits } from "./test-util"

const NOW = new Date()
const ago = (ms: number) => new Date(NOW.getTime() - ms)
const DAY = 86_400_000

test("users, devices and content", async () => {
    const before = await getSystemStats(NOW)
    const s = await seedSchedule() // a user with a paired device, a contact, a template and an active schedule
    const old = await seedSchedule({ paired: false })
    await db.updateTable("users").set({ created_at: ago(40 * DAY) }).where("user_id", "=", old.user_id).execute()
    await db.updateTable("schedules").set({ active: false }).where("schedule_id", "=", old.schedule_id).execute()
    const done = await seedSchedule({ user_id: s.user_id })
    await db.updateTable("schedules").set({ completed: true }).where("schedule_id", "=", done.schedule_id).execute()
    const after = await getSystemStats(NOW)
    const grew = (k: keyof typeof after) => (after[k] as number) - (before[k] as number)
    expect([grew("users"), grew("new_users"), grew("users_with_paired_device")]).toEqual([2, 1, 1])
    expect([grew("devices"), grew("paired_devices")]).toEqual([3, 2])
    expect([grew("contacts"), grew("templates"), grew("active_schedules")]).toEqual([3, 3, 1])
    expect(after).not.toHaveProperty("failed_schedules")
})

test("messages of the last 30 days, the queue and the most common errors", async () => {
    const before = await getSystemStats(NOW)
    const s = await seedSchedule({ runAt: ago(DAY) }) // pending and late
    await seedSchedule({ runAt: new Date(NOW.getTime() + DAY) }) // pending, not due
    const error = `boom ${crypto.randomUUID()}`
    let n = 0
    const result = async (status: SentStatus, created_at = ago(1000), why: string | null = null) => {
        const run_at_id = await seedRun(s, ago(2 * DAY + ++n * 1000))
        await db.insertInto("sent").values({ run_at_id, user_id: s.user_id, status, created_at, error: why }).execute()
    }
    for (let i = 0; i < 100; i++) await result("failed", ago(1000), error) // makes this error the most common one
    await result("missed")
    await result("failed", ago(50 * DAY), error) // too old
    await result("missed", ago(50 * DAY))
    await spendCredits(s.user_id, 2, ago(1000)) // sent, also with no run left to show
    await spendCredits(s.user_id, 1, ago(50 * DAY))
    const after = await getSystemStats(NOW)
    expect(after.sent - before.sent).toBe(2)
    expect(after.failed - before.failed).toBe(101)
    expect([after.queued - before.queued, after.late - before.late]).toEqual([2, 1])
    expect(after.errors[0]).toEqual({ error, count: 100 })
})

test("payments without refunds, and opt-outs", async () => {
    const before = await getSystemStats(NOW)
    const u = await makeUser()
    const pay = async (created_at = ago(1000)) => {
        const payment_id = `pay_stats_${crypto.randomUUID()}`
        await db.insertInto("payments").values({ payment_id, user_id: u.user_id, product_id: "p", created_at }).execute()
        return payment_id
    }
    await pay()
    await pay(ago(50 * DAY))
    await db.insertInto("refunds").values({ payment_id: await pay() }).execute()
    const phone = `9${Math.floor(Math.random() * 1e9)}`
    await db.insertInto("removals").values({ user_id: u.user_id, sender_phone: "972500000000", phone }).execute()
    const after = await getSystemStats(NOW)
    await db.deleteFrom("removals").where("phone", "=", phone).execute() // removals outlive their user
    expect([after.purchases - before.purchases, after.recent_purchases - before.recent_purchases, after.paying_users - before.paying_users]).toEqual([2, 1, 1])
    expect(after.opt_outs - before.opt_outs).toBe(1)
})

test("onboarding funnel: users of the last 30 days that reached each step", async () => {
    const before = await getOnboardingFunnel(NOW)
    const step = (user_id: number, ...steps: number[]) =>
        Promise.all(steps.map((s) => db.insertInto("onboarding_steps").values({ user_id, step: s }).execute()))
    const a = await makeUser()
    await step(a.user_id, OnboardingStep.Paired, OnboardingStep.Questionnaire, OnboardingStep.TestSent, OnboardingStep.Done)
    const b = await makeUser()
    await step(b.user_id, OnboardingStep.Paired, OnboardingStep.QuestionnaireSkipped, OnboardingStep.TestSkipped)
    await makeUser() // signed up only
    const c = await makeUser() // paired a device (for example through MCP) but the Paired marker was never written
    await db.insertInto("devices").values({ user_id: c.user_id, name: "P", paired_at: new Date() }).execute()
    for (const u of [a, b]) await db.insertInto("devices").values({ user_id: u.user_id, name: "P", paired_at: new Date() }).execute()
    const old = await makeUser() // outside the window
    await db.updateTable("users").set({ created_at: ago(40 * DAY) }).where("user_id", "=", old.user_id).execute()
    await step(old.user_id, OnboardingStep.Paired, OnboardingStep.Done)
    const after = await getOnboardingFunnel(NOW)
    const grew = (k: keyof typeof after) => after[k] - before[k]
    expect([grew("signed_up"), grew("paired"), grew("questionnaire"), grew("questionnaire_skipped")]).toEqual([4, 3, 1, 1])
    expect([grew("test_sent"), grew("test_skipped"), grew("done")]).toEqual([1, 1, 1])
})

test("the admin home page shows them", async () => {
    const admin = await makeUser()
    const { email } = await db.selectFrom("users").select("email").where("user_id", "=", admin.user_id).executeTakeFirstOrThrow()
    const old = process.env.ADMIN_EMAIL
    process.env.ADMIN_EMAIL = email
    try {
        const html = await (await app.request("/admin", { headers: { cookie: cookieFor(admin.user_id) } })).text()
        for (const label of ["Messages, last 30 days", "Queue", "Purchases", "Paired devices", "Onboarding", "Questionnaire skipped"]) expect(html).toContain(label)
    } finally {
        if (old === undefined) delete process.env.ADMIN_EMAIL
        else process.env.ADMIN_EMAIL = old
    }
})
