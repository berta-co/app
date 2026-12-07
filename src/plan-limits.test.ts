// The plan limits hold under parallel requests, and when a finished schedule is edited back to life.
import { describe, expect, setDefaultTimeout, test } from "bun:test"
import { db } from "../db"
import { seedSchedule } from "./test-seed"
import { addContact, addContacts, addSchedule, addSchedules, addTemplate, editSchedule } from "./api"
import { BASE } from "./limits"
import { LimitError, getUsage } from "./quota"

setDefaultTimeout(60_000)
const dtstart = "2031-05-05T09:00:00"

/** A user with `open` schedules that count toward the limit, plus one finished one. */
const account = async (open: number) => {
    const done = await seedSchedule({ dtstart: "2020-01-01T09:00:00" })
    await db.updateTable("schedules").set({ completed: true }).where("schedule_id", "=", done.schedule_id).execute()
    const spec = { title: "s", device_id: done.device_id, contact_id: done.contact_id, template_id: done.template_id, dtstart, rrule: "FREQ=DAILY" }
    if (open) await db.insertInto("schedules").values(Array.from({ length: open }, () => ({ user_id: done.user_id, ...spec }))).execute()
    return { user_id: done.user_id, schedule_id: done.schedule_id, spec, done: { ...spec, schedule_id: done.schedule_id, dtstart: "2020-01-01T09:00:00", rrule: "FREQ=DAILY;COUNT=1" } }
}

/** Runs the calls at once; how many succeeded, and that the others were refused for the limit. */
const race = async (calls: (() => Promise<unknown>)[]) => {
    const results = await Promise.allSettled(calls.map((c) => c()))
    for (const r of results) if (r.status === "rejected") expect(r.reason).toBeInstanceOf(LimitError)
    return results.filter((r) => r.status === "fulfilled").length
}
const times = <T>(n: number, f: (i: number) => T) => Array.from({ length: n }, (_, i) => f(i))
const phone = () => `9${Math.floor(Math.random() * 1e10)}`

describe("parallel requests", () => {
    test("templates", async () => {
        const a = await account(0) // has one template
        expect(await race(times(12, (i) => () => addTemplate(a.user_id, { name: `t${i}`, body: "hi", lang: "en" }, "http://x")))).toBe(BASE.templates - 1)
        expect((await getUsage(a.user_id)).templates.used).toBe(BASE.templates)
    })

    test("contacts, single and batch", async () => {
        const a = await account(0) // has one contact
        await db.insertInto("contacts").values(times(BASE.contacts - 3, () => ({ user_id: a.user_id, first_name: "c", last_name: "", phone: phone() }))).execute()
        const one = () => addContact(a.user_id, { first_name: "n", phone: phone() })
        const batch = () => addContacts(a.user_id, { contacts: [{ first_name: "n", phone: phone() }, { first_name: "m", phone: phone() }] })
        await race([one, batch, one, batch, one, batch])
        expect((await getUsage(a.user_id)).contacts.used).toBeLessThanOrEqual(BASE.contacts)
    })

    test("schedules, single and batch", async () => {
        const a = await account(BASE.schedules - 2)
        const one = () => addSchedule(a.user_id, a.spec)
        const batch = () => addSchedules(a.user_id, { schedules: [a.spec, a.spec] })
        await race([one, batch, one, batch, one, batch])
        expect((await getUsage(a.user_id)).schedules.used).toBeLessThanOrEqual(BASE.schedules)
    })

    test("reactivating finished schedules", async () => {
        const a = await account(BASE.schedules - 1)
        const ids = [a.schedule_id]
        for (let i = 0; i < 4; i++) ids.push((await db.insertInto("schedules").values({ user_id: a.user_id, ...a.spec, completed: true }).returning("schedule_id").executeTakeFirstOrThrow()).schedule_id)
        expect(await race(ids.map((schedule_id) => () => editSchedule(a.user_id, { ...a.spec, schedule_id, dtstart: "2032-01-01T09:00:00" })))).toBe(1)
        expect((await getUsage(a.user_id)).schedules.used).toBe(BASE.schedules)
    })
})

const completed = (schedule_id: number) => db.selectFrom("schedules").select(["completed", "title"]).where("schedule_id", "=", schedule_id).executeTakeFirstOrThrow()

test("at the limit a finished schedule cannot be reactivated, and nothing changes", async () => {
    const a = await account(BASE.schedules)
    await expect(editSchedule(a.user_id, { ...a.done, title: "again", dtstart })).rejects.toBeInstanceOf(LimitError)
    expect(await completed(a.schedule_id)).toEqual({ completed: true, title: "" })
})

test("at the limit a finished schedule can be renamed, and stays finished", async () => {
    const a = await account(BASE.schedules)
    await editSchedule(a.user_id, { ...a.done, title: "renamed" })
    expect(await completed(a.schedule_id)).toEqual({ completed: true, title: "renamed" })
})

test("at the limit a schedule completed by mistake is not brought back by an edit, and nothing changes", async () => {
    const a = await account(BASE.schedules)
    await db.updateTable("schedules").set({ dtstart, rrule: "FREQ=DAILY" }).where("schedule_id", "=", a.schedule_id).execute()
    await expect(editSchedule(a.user_id, { ...a.spec, schedule_id: a.schedule_id, title: "again" })).rejects.toBeInstanceOf(LimitError)
    expect(await completed(a.schedule_id)).toEqual({ completed: true, title: "" })
    expect(await db.selectFrom("run_at").select("run_at_id").where("schedule_id", "=", a.schedule_id).execute()).toEqual([])
})

test("below the limit an edit brings back a schedule completed by mistake", async () => {
    const a = await account(BASE.schedules - 1)
    await db.updateTable("schedules").set({ dtstart, rrule: "FREQ=DAILY" }).where("schedule_id", "=", a.schedule_id).execute()
    await editSchedule(a.user_id, { ...a.spec, schedule_id: a.schedule_id, title: "again" })
    expect(await completed(a.schedule_id)).toEqual({ completed: false, title: "again" })
})

test("at the limit an open schedule can still be edited", async () => {
    const a = await account(BASE.schedules - 1)
    const { schedule_id } = await addSchedule(a.user_id, a.spec)
    await editSchedule(a.user_id, { ...a.spec, schedule_id, rrule: "FREQ=WEEKLY" })
    expect((await completed(schedule_id)).completed).toBe(false)
})
