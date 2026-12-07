// The Analytics tab's numbers: messages of the last 30 days, and the recipients who used the removal link.
import { expect, test } from "bun:test"
import { db, type SentStatus } from "../db"
import { seedRun, seedSchedule } from "./test-seed"
import { getAnalytics } from "./api"
import app from "./app"
import { remove } from "./removals"
import { bearerFor, cookieFor, makeUser } from "./test-util"

type Seed = Awaited<ReturnType<typeof seedSchedule>>
const at = (daysAgo: number) => new Date(Date.now() - daysAgo * 86_400_000)
/** A run of the schedule with its result, both `daysAgo`. */
const result = async (s: Seed, status: SentStatus, daysAgo: number) => {
    const when = at(daysAgo)
    const run_at_id = await seedRun(s, when)
    await db.insertInto("sent").values({ run_at_id, user_id: s.user_id, status, created_at: when }).execute()
}
const phoneOf = async (s: Seed) => (await db.selectFrom("contacts").select("phone").where("contact_id", "=", s.contact_id).executeTakeFirstOrThrow()).phone

test("a new account has nothing to show", async () => {
    const { user_id } = await makeUser()
    expect(await getAnalytics(user_id)).toEqual({ days: 30, sent: 0, failed: 0, opt_outs: { total: 0, recent: 0, items: [] } })
})

test("counts the user's results of the last 30 days: missed counts as failed, a pending run as neither", async () => {
    const s = await seedSchedule({ rrule: "FREQ=DAILY" })
    const other = await seedSchedule()
    await result(s, "sent", 1)
    await result(s, "sent", 2)
    await result(s, "failed", 3)
    await result(s, "missed", 4)
    await result(s, "missed", 5)
    await seedRun(s, at(0))
    await result(other, "sent", 1)
    // Too old.
    await result(s, "sent", 40)
    await result(s, "failed", 41)
    expect(await getAnalytics(s.user_id)).toMatchObject({ sent: 2, failed: 3 })
})

test("messages of a deleted schedule are not counted", async () => {
    const s = await seedSchedule()
    await result(s, "sent", 1)
    await result(s, "failed", 2)
    await db.deleteFrom("schedules").where("schedule_id", "=", s.schedule_id).execute()
    expect(await getAnalytics(s.user_id)).toMatchObject({ sent: 0, failed: 0 })
})

test("lists who opted out, once per number, newest first, only the user's own", async () => {
    const a = await seedSchedule()
    const b = await seedSchedule({ user_id: a.user_id })
    const other = await seedSchedule()
    const [pa, pb, po] = [await phoneOf(a), await phoneOf(b), await phoneOf(other)]
    await remove({ user_id: a.user_id, sender_phone: "972500000001", phone: pa })
    await remove({ user_id: a.user_id, sender_phone: "972500000002", phone: pa })
    await db.updateTable("removals").set({ created_at: at(45) }).where("user_id", "=", a.user_id).where("phone", "=", pa).execute()
    await remove({ user_id: a.user_id, sender_phone: "972500000001", phone: pb })
    await remove({ user_id: other.user_id, sender_phone: "972500000003", phone: po })

    const { opt_outs } = await getAnalytics(a.user_id)
    expect(opt_outs).toMatchObject({ total: 2, recent: 1 })
    expect(opt_outs.items.map((i) => [i.phone, i.contact_name])).toEqual([[pb, "Ann Lee"], [pa, "Ann Lee"]])

    // The opt-out stays listed when the contact is gone.
    await db.deleteFrom("contacts").where("contact_id", "=", a.contact_id).execute()
    expect((await getAnalytics(a.user_id)).opt_outs.items.at(-1)).toMatchObject({ phone: pa, contact_name: null })
})

test("is served to the dashboard and to assistants", async () => {
    const { user_id } = await makeUser()
    const web = await app.request("/api/analytics", { headers: { cookie: cookieFor(user_id) } })
    expect(web.status).toBe(200)
    expect(await web.json()).toMatchObject({ sent: 0, opt_outs: { total: 0 } })
    const mcp = await app.request("/mcp", {
        method: "POST",
        headers: { authorization: `Bearer ${await bearerFor(user_id)}`, "content-type": "application/json", accept: "application/json, text/event-stream" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "get_analytics", arguments: {} } }),
    })
    expect(await mcp.text()).toContain("opt_outs")
})
