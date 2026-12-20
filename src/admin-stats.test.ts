// The numbers on the admin panel's home page. They count every account, so the tests compare before and after.
import { expect, test } from "bun:test"
import { db, type SentStatus } from "../db"
import { getFunnel, getSystemStats, type FunnelRow } from "./admin-stats"
import app from "./app"
import { EmailKind, Source, utcDay } from "./funnel"
import { seedRun, seedSchedule } from "./test-seed"
import { cookieFor, makeUser, spendCredits } from "./test-util"

const NOW = new Date()
const ago = (ms: number) => new Date(NOW.getTime() - ms)
const DAY = 86_400_000

test("users, paired devices and the messages of the last 30 days", async () => {
    const before = await getSystemStats(NOW)
    const s = await seedSchedule()
    await seedSchedule({ paired: false })
    let n = 0
    const result = async (status: SentStatus, created_at = ago(1000)) => {
        const run_at_id = await seedRun(s, ago(2 * DAY + ++n * 1000))
        await db.insertInto("sent").values({ run_at_id, user_id: s.user_id, status, created_at }).execute()
    }
    await result("failed")
    await result("missed")
    await result("failed", ago(50 * DAY)) // too old
    await spendCredits(s.user_id, 2, ago(1000))
    await spendCredits(s.user_id, 1, ago(50 * DAY))
    const after = await getSystemStats(NOW)
    const grew = (k: keyof typeof after) => after[k] - before[k]
    expect([grew("users"), grew("paired_devices"), grew("sent"), grew("failed")]).toEqual([2, 1, 2, 2])
})

const rowOf = (rows: FunnelRow[], source: number | null): FunnelRow =>
    rows.find((r) => r.source === source) ?? { source, steps: [0, 0, 0, 0, 0, 0, 0, 0], mail: [[0, 0], [0, 0], [0, 0], [0, 0]] }
const minus = (a: number[], b: number[]) => a.map((n, i) => n - b[i]!)

test("the funnel counts visitors, accounts and emails by source", async () => {
    const before = rowOf((await getFunnel(NOW)).rows, Source.Search)
    const visit = (signin: boolean, day = utcDay(0, NOW)) =>
        db.insertInto("visits").values({ day, visitor: crypto.randomUUID(), source: Source.Search, signin }).execute()
    await visit(true)
    await visit(false)
    await visit(true, utcDay(40, NOW)) // too old

    // A later step counts for the earlier ones: this one has a schedule and no paired device any more.
    const scheduled = await seedSchedule({ paired: false })
    const paired = await makeUser()
    await db.insertInto("devices").values({ user_id: paired.user_id, name: "P", paired_at: NOW }).execute()
    const bought = await makeUser()
    await db.insertInto("templates").values({ user_id: bought.user_id, name: "T", body: "b", lang: "en", created_at: NOW }).execute()
    const payment_id = `pay_funnel_${crypto.randomUUID()}`
    await db.insertInto("payments").values({ payment_id, user_id: bought.user_id, product_id: "p" }).execute()
    for (const user_id of [scheduled.user_id, paired.user_id, bought.user_id]) await db.updateTable("users").set({ source: Source.Search }).where("user_id", "=", user_id).execute()

    const email = (user_id: number, kind: number, clicked = false, sent_at = ago(1000)) =>
        db.insertInto("email_sends").values({ token: crypto.randomUUID(), user_id, kind, sent_at, clicked_at: clicked ? NOW : null }).execute()
    await email(paired.user_id, EmailKind.Welcome, true)
    await email(paired.user_id, EmailKind.Contacts)
    await email(scheduled.user_id, EmailKind.App, true)
    await email(scheduled.user_id, EmailKind.App, true, ago(50 * DAY)) // too old

    const funnel = await getFunnel(NOW)
    const after = rowOf(funnel.rows, Source.Search)
    expect(minus(after.steps, before.steps)).toEqual([2, 1, 3, 2, 2, 1, 0, 1])
    expect(after.mail.map((m, i) => minus(m, before.mail[i]!))).toEqual([[1, 1], [1, 0], [1, 1], [0, 0]])
    expect(funnel.visitsSince! <= utcDay(40, NOW)).toBe(true)
})

test("the admin's own account is left out", async () => {
    const admin = await makeUser()
    const { email } = await db.selectFrom("users").select("email").where("user_id", "=", admin.user_id).executeTakeFirstOrThrow()
    const count = async () => [(await getSystemStats()).users, (await getFunnel()).rows.reduce((t, r) => t + r.steps[2]!, 0)]
    const old = process.env.ADMIN_EMAIL
    delete process.env.ADMIN_EMAIL
    try {
        const all = await count()
        process.env.ADMIN_EMAIL = email
        expect(await count()).toEqual([all[0]! - 1, all[1]! - 1])
    } finally {
        if (old === undefined) delete process.env.ADMIN_EMAIL
        else process.env.ADMIN_EMAIL = old
    }
})

test("the admin home page shows the numbers and the funnel, and no other statistics", async () => {
    const admin = await makeUser()
    const { email } = await db.selectFrom("users").select("email").where("user_id", "=", admin.user_id).executeTakeFirstOrThrow()
    const old = process.env.ADMIN_EMAIL
    process.env.ADMIN_EMAIL = email
    try {
        const html = await (await app.request("/admin", { headers: { cookie: cookieFor(admin.user_id) } })).text()
        for (const label of ["Paired devices", "Messages sent, 30 days", "Messages failed, 30 days", "data-funnel", "/admin-funnel.js?v="]) expect(html).toContain(label)
        for (const label of ["Queue", "Purchases", "Onboarding", "Of active users"]) expect(html).not.toContain(label)
        expect((await app.request("/admin-funnel.js")).status).toBe(200)
    } finally {
        if (old === undefined) delete process.env.ADMIN_EMAIL
        else process.env.ADMIN_EMAIL = old
    }
})
