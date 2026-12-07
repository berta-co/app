import { expect, setDefaultTimeout, test } from "bun:test"
import { db } from "../db"
import { grantCredits, grantFreeCredits } from "./credits"
import { ADDON, BASE, FEEDBACK_PER_USER, FREE_CREDITS, LOW_CREDITS } from "./limits"
import { LimitError, assertCanAdd, assertCanAddFeedback, assertCanSend, getBalance, getFeedbackRemaining, getUsage } from "./quota"
import { seedRun } from "./test-seed"
import { makeUser, spendCredits } from "./test-util"

setDefaultTimeout(60_000)

const seedContacts = (user_id: number, n: number) =>
    db.insertInto("contacts").values(Array.from({ length: n }, (_, i) => ({ user_id, first_name: `c${i}`, phone: `1555${String(i).padStart(7, "0")}` }))).execute()

/** A schedule to hang runs on. */
const makeSchedule = async (user_id: number) => {
    const device = await db.insertInto("devices").values({ user_id, name: "d" }).returning("device_id").executeTakeFirstOrThrow()
    const contact = await db.insertInto("contacts").values({ user_id, first_name: "x", phone: `9${Math.floor(Math.random() * 1e9)}` }).returning("contact_id").executeTakeFirstOrThrow()
    const template = await db.insertInto("templates").values({ user_id, name: "t", body: "b", lang: "en" }).returning("template_id").executeTakeFirstOrThrow()
    return db
        .insertInto("schedules")
        .values({ user_id, device_id: device.device_id, contact_id: contact.contact_id, template_id: template.template_id, dtstart: new Date("2030-01-01T09:00:00Z"), rrule: "FREQ=DAILY;COUNT=1" })
        .returning("schedule_id")
        .executeTakeFirstOrThrow()
}

let seq = 0 // distinct times for the seeded runs of a schedule
const seedResults = async (user_id: number, schedule_id: number, n: number, status: "sent" | "failed") => {
    for (let i = 0; i < n; i++) {
        const run_at_id = await seedRun({ user_id, schedule_id }, new Date(Date.now() - seq++ * 1000))
        await db.insertInto("sent").values({ run_at_id, user_id, status }).execute()
    }
}

const FREE = BASE

/** A one-time add-on purchase, as the Dodo webhook records it. */
const buy = async (user_id: number, resource: "contacts" | "templates" | "schedules" | "daily_messages", amount: number) => {
    const payment_id = "pay_" + crypto.randomUUID()
    await db.insertInto("payments").values({ payment_id, user_id, product_id: "pdt_test" }).execute()
    await db.insertInto("limit_purchases").values({ user_id, resource, amount, payment_id }).execute()
}

test("free base limits and the one-time add-on size", () => {
    expect(BASE).toEqual({ contacts: 50, groups: 10, templates: 5, schedules: 50, devices: 2, daily_messages: 50 })
    expect(ADDON).toEqual({ contacts: 50, groups: 5, templates: 5, schedules: 50, devices: 1, daily_messages: 20, priceUsd: 9.9 })
})

test("a fresh user has no usage and the free credits", async () => {
    const u = await makeUser()
    expect(await getUsage(u.user_id)).toEqual({
        contacts: { used: 0, limit: 50, purchased: 0 },
        groups: { used: 0, limit: 10, purchased: 0 },
        templates: { used: 0, limit: 5, purchased: 0 },
        schedules: { used: 0, limit: 50, purchased: 0 },
        devices: { used: 0, limit: 2, purchased: 0 },
        daily_messages: { used: 0, limit: 50, purchased: 0 },
        credits: { balance: FREE_CREDITS, low: false, granted: FREE_CREDITS, sent: 0 },
    })
})

test("free credits are granted once per account", async () => {
    const u = await makeUser()
    await grantFreeCredits(u.user_id)
    await grantFreeCredits(u.user_id)
    expect(await getBalance(u.user_id)).toBe(FREE_CREDITS)
})

test("getUsage for an unknown user throws", async () => {
    await expect(getUsage(999_999_999)).rejects.toThrow("user not found")
})

test("contacts: allowed up to the tier limit, then LimitError", async () => {
    const u = await makeUser()
    await seedContacts(u.user_id, FREE.contacts - 1)
    await assertCanAdd(u.user_id, "contacts")
    await db.insertInto("contacts").values({ user_id: u.user_id, first_name: "last", phone: "777" }).execute()
    const err = await assertCanAdd(u.user_id, "contacts").catch((e) => e)
    expect(err).toBeInstanceOf(LimitError)
    expect(err.resource).toBe("contacts")
    await expect(assertCanAdd(u.user_id, "contacts", 0)).resolves.toBeUndefined()
})

test("bulk adds are checked as a whole", async () => {
    const u = await makeUser()
    await seedContacts(u.user_id, 45)
    await expect(assertCanAdd(u.user_id, "contacts", 5)).resolves.toBeUndefined()
    await expect(assertCanAdd(u.user_id, "contacts", 6)).rejects.toBeInstanceOf(LimitError)
})

test("templates: free limit of 5", async () => {
    const u = await makeUser()
    await db.insertInto("templates").values(Array.from({ length: 5 }, (_, i) => ({ user_id: u.user_id, name: `t${i}`, body: "b", lang: "en" }))).execute()
    await expect(assertCanAdd(u.user_id, "templates")).rejects.toMatchObject({ resource: "templates", limit: 5 })
})

test("schedules: active ones count, completed ones don't", async () => {
    const u = await makeUser()
    const a = await makeSchedule(u.user_id)
    await makeSchedule(u.user_id)
    expect((await getUsage(u.user_id)).schedules.used).toBe(2)
    await db.updateTable("schedules").set({ completed: true }).where("schedule_id", "=", a.schedule_id).execute()
    expect((await getUsage(u.user_id)).schedules.used).toBe(1)
})

test("limits are per user; each add-on purchase adds to its own resource, repeatedly", async () => {
    const a = await makeUser()
    const b = await makeUser()
    await seedContacts(a.user_id, FREE.contacts)
    await expect(assertCanAdd(a.user_id, "contacts")).rejects.toBeInstanceOf(LimitError)
    await expect(assertCanAdd(b.user_id, "contacts")).resolves.toBeUndefined()
    await buy(a.user_id, "contacts", ADDON.contacts)
    await expect(assertCanAdd(a.user_id, "contacts")).resolves.toBeUndefined()
    await buy(a.user_id, "contacts", ADDON.contacts)
    await buy(a.user_id, "templates", ADDON.templates)
    const usage = await getUsage(a.user_id)
    expect(usage.contacts).toEqual({ used: 50, limit: 150, purchased: 100 })
    expect(usage.templates).toEqual({ used: 0, limit: 10, purchased: 5 })
    expect(usage.schedules).toEqual({ used: 0, limit: 50, purchased: 0 })
    expect((await getUsage(b.user_id)).contacts.limit).toBe(50)
})

test("credits: the balance counts sent messages, also those without a run", async () => {
    const u = await makeUser()
    await spendCredits(u.user_id, 3)
    expect(await getBalance(u.user_id)).toBe(FREE_CREDITS - 3)
    expect((await getUsage(u.user_id)).credits.balance).toBe(FREE_CREDITS - 3)
})

test("credits: balance = granted - sent; failed sends are free; a small overdraft is allowed", async () => {
    const u = await makeUser()
    const { schedule_id } = await makeSchedule(u.user_id)
    await seedResults(u.user_id, schedule_id, 5, "failed")
    expect(await getBalance(u.user_id)).toBe(FREE_CREDITS)
    await seedResults(u.user_id, schedule_id, FREE_CREDITS - 1, "sent")
    expect(await getBalance(u.user_id)).toBe(1)
    await assertCanSend(u.user_id)
    await seedResults(u.user_id, schedule_id, 1, "sent")
    await expect(assertCanSend(u.user_id)).rejects.toMatchObject({ resource: "credits", message: "out of credits" })
    // a racing send may still be recorded: the balance just goes negative and is tracked
    await seedResults(u.user_id, schedule_id, 2, "sent")
    expect(await getBalance(u.user_id)).toBe(-2)
    expect((await getUsage(u.user_id)).credits).toEqual({ balance: -2, low: true, granted: FREE_CREDITS, sent: FREE_CREDITS + 2 })
    await db.insertInto("limit_adjustments").values({ user_id: u.user_id, resource: "daily_messages", amount: 1000 }).execute() // this is about credits
    await grantCredits(u.user_id, 100, "promo")
    expect(await getBalance(u.user_id)).toBe(98)
    await assertCanSend(u.user_id, 98)
    await expect(assertCanSend(u.user_id, 99)).rejects.toBeInstanceOf(LimitError)
})

test("low flag turns on at the threshold", async () => {
    const u = await makeUser()
    await grantCredits(u.user_id, -(FREE_CREDITS - LOW_CREDITS - 1))
    expect((await getUsage(u.user_id)).credits.low).toBe(false)
    await grantCredits(u.user_id, -1)
    expect((await getUsage(u.user_id)).credits).toEqual({ balance: LOW_CREDITS, low: true, granted: expect.any(Number), sent: expect.any(Number) })
})

test("feedback: 10 at a time, deleting frees a slot", async () => {
    const u = await makeUser()
    expect(await getFeedbackRemaining(u.user_id)).toBe(FEEDBACK_PER_USER)
    await db.insertInto("feedback").values(Array.from({ length: 10 }, (_, i) => ({ user_id: u.user_id, body: `f${i}` }))).execute()
    expect(await getFeedbackRemaining(u.user_id)).toBe(0)
    const err = await assertCanAddFeedback(u.user_id).catch((e) => e)
    expect(err).toBeInstanceOf(LimitError)
    expect(err.resource).toBe("feedback")
    expect(err.limit).toBe(10)
    expect(err.message).toBe("limit reached: feedback (10)")
    await db.deleteFrom("feedback").where("user_id", "=", u.user_id).where("body", "=", "f0").execute()
    await assertCanAddFeedback(u.user_id)
    expect(await getFeedbackRemaining(u.user_id)).toBe(1)
})

test("grantFreeCredits reports whether it granted (true once, so signup alerts fire once)", async () => {
    const u = await makeUser() // makeUser already granted
    expect(await grantFreeCredits(u.user_id)).toBe(false)
    const fresh = await db.insertInto("users").values({ email: `test-${crypto.randomUUID()}@example.invalid` }).returning("user_id").executeTakeFirstOrThrow()
    try {
        expect(await grantFreeCredits(fresh.user_id)).toBe(true)
        expect(await grantFreeCredits(fresh.user_id)).toBe(false)
    } finally {
        await db.deleteFrom("users").where("user_id", "=", fresh.user_id).execute()
    }
})

test("daily limit: counts the sends of the last 24 hours only", async () => {
    const u = await makeUser()
    await grantCredits(u.user_id, 200)
    await spendCredits(u.user_id, 10, new Date(Date.now() - 24 * 3600_000 - 60_000))
    await spendCredits(u.user_id, 49, new Date(Date.now() - 23 * 3600_000))
    expect((await getUsage(u.user_id)).daily_messages.used).toBe(49)
    await assertCanSend(u.user_id)
    await spendCredits(u.user_id, 1)
    await expect(assertCanSend(u.user_id)).rejects.toMatchObject({ resource: "daily_messages", limit: 50 })
})

test("daily limit: each add-on adds 20", async () => {
    const u = await makeUser()
    await grantCredits(u.user_id, 200)
    await spendCredits(u.user_id, 50)
    await buy(u.user_id, "daily_messages", ADDON.daily_messages)
    expect((await getUsage(u.user_id)).daily_messages).toEqual({ used: 50, limit: 70, purchased: 20 })
    await assertCanSend(u.user_id)
})

test("daily limit: out of credits is reported first", async () => {
    const u = await makeUser()
    await spendCredits(u.user_id, 50) // more than the free credits
    await expect(assertCanSend(u.user_id)).rejects.toMatchObject({ resource: "credits" })
})
