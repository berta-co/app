import { expect, setDefaultTimeout, test } from "bun:test"
import { db } from "../db"
import { grantCredits } from "../src/credits"
import { Notification } from "../src/notifications"
import { seedRun, seedSchedule } from "../src/test-seed"
import { makeUser, spendCredits } from "../src/test-util"
import { FREE_CREDITS } from "../src/limits"
import { alertCredits } from "./credit-alerts"

setDefaultTimeout(60_000)

const types = async (user_id: number) => (await db.selectFrom("notifications").select("type").where("user_id", "=", user_id).execute()).map((r) => r.type)

const addSchedule = async (user_id: number) => {
    const device = await db.insertInto("devices").values({ user_id, name: "d" }).returning("device_id").executeTakeFirstOrThrow()
    const contact = await db.insertInto("contacts").values({ user_id, first_name: "x", phone: `9${Math.floor(Math.random() * 1e9)}` }).returning("contact_id").executeTakeFirstOrThrow()
    const template = await db.insertInto("templates").values({ user_id, name: "t", body: "b", lang: "en" }).returning("template_id").executeTakeFirstOrThrow()
    await db.insertInto("schedules").values({ user_id, device_id: device.device_id, contact_id: contact.contact_id, template_id: template.template_id, dtstart: new Date("2030-01-01T09:00:00Z"), rrule: "FREQ=DAILY" }).execute()
}

test("alerts only users with an active schedule, once; out of credits pauses and notifies", async () => {
    const closing = await makeUser() // 5 left at 35 a month: 4 days
    const idle = await makeUser() // same, nothing scheduled
    const healthy = await makeUser()
    const empty = await makeUser()
    for (const u of [closing, idle]) await spendCredits(u.user_id, FREE_CREDITS - 5)
    await spendCredits(empty.user_id, FREE_CREDITS)
    await grantCredits(empty.user_id, 0)
    for (const u of [closing, healthy, empty]) await addSchedule(u.user_id)

    await alertCredits()
    expect(await types(closing.user_id)).toEqual(expect.arrayContaining([Notification.RunwayDays30, Notification.RunwayDays7]))
    expect(await types(idle.user_id)).toEqual([]) // nothing scheduled
    expect(await types(healthy.user_id)).toEqual([]) // no recent pace
    expect(await types(empty.user_id)).toEqual([Notification.OutOfCredits])
    expect((await db.selectFrom("schedules").select("active").where("user_id", "=", empty.user_id).execute()).every((s) => !s.active)).toBe(true)

    const before = (await types(closing.user_id)).length
    await alertCredits()
    expect((await types(closing.user_id)).length).toBe(before)
})

test("sent runs count towards the balance and the pace; failed and missed ones do not", async () => {
    const results = async (status: "sent" | "failed" | "missed", n: number) => {
        const s = await seedSchedule()
        for (let i = 0; i < n; i++) {
            const run_at_id = await seedRun(s, new Date(Date.now() - i * 1000))
            await db.insertInto("sent").values({ run_at_id, user_id: s.user_id, status }).execute()
        }
        return s.user_id
    }
    const closing = await results("sent", FREE_CREDITS - 5)
    const empty = await results("sent", FREE_CREDITS)
    const failed = await results("failed", FREE_CREDITS)
    const missed = await results("missed", FREE_CREDITS)

    await alertCredits()
    expect(await types(closing)).toEqual(expect.arrayContaining([Notification.RunwayDays30, Notification.RunwayDays7]))
    expect(await types(empty)).toEqual([Notification.OutOfCredits])
    expect(await types(failed)).toEqual([])
    expect(await types(missed)).toEqual([])
})

test("being out of credits pauses as the user would: pending runs go, runs with a result stay", async () => {
    const s = await seedSchedule({ rrule: "FREQ=DAILY" })
    await seedRun(s, new Date(Date.now() + 3600_000))
    const done = await seedRun(s, new Date(Date.now() - 1000))
    await db.insertInto("sent").values({ run_at_id: done, user_id: s.user_id, status: "failed" }).execute()
    await spendCredits(s.user_id, FREE_CREDITS)

    await alertCredits()

    expect(await db.selectFrom("run_at").select("run_at_id").where("user_id", "=", s.user_id).execute()).toEqual([{ run_at_id: done }])
    expect(await db.selectFrom("schedules").select("active").where("schedule_id", "=", s.schedule_id).executeTakeFirstOrThrow()).toEqual({ active: false })
})
