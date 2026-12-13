import { afterEach, beforeEach, expect, setDefaultTimeout, spyOn, test } from "bun:test"
import sharp from "sharp"
import { config } from "../config"
import { db } from "../db"
import { seedRun, seedSchedule } from "./test-seed"
import app from "./app"
import { getApps } from "./dash-data"
import { addContact, addSchedule, addTemplate, deleteContact, deleteSchedule, deleteTemplate, deleteTemplateImage, editContact, editSchedule, editTemplate, sendMessage, setTemplateImage, setTimezone } from "./api"
import { handleDodoEvent } from "./billing"
import { grantCredits, grantFreeCredits } from "./credits"
import { markDeviceLoggedOut } from "./device-alerts"
import { memorySpace, setSpace } from "./media"
import { pauseAll } from "./pause"
import { planAll } from "./planning"
import { setPushSpy } from "./push"
import { markMissed, recordResult, type Outcome } from "./runs"
import type { StoreName } from "./store-names"
import { bearerFor, cookieFor, makeUser } from "./test-util"

setDefaultTimeout(60_000)
const MIN = 60_000
const H = 60 * MIN

let seen: [number, StoreName[]][] = []
setPushSpy((u, s) => void seen.push([u, s]))
beforeEach(() => setSpace(memorySpace()))
afterEach(() => {
    seen = []
    setSpace(undefined)
})
const storesOf = (user_id: number) => [...new Set(seen.filter(([u]) => u === user_id).flatMap(([, s]) => s))].sort()
const none = (user_id: number) => expect(seen.filter(([u]) => u === user_id)).toEqual([])
const phone = () => `9${Math.floor(Math.random() * 1e9)}`

/** A schedule with a run due now. */
const due = async () => {
    const s = await seedSchedule()
    const run = { run_id: await seedRun(s, new Date()), user_id: s.user_id }
    seen = []
    return { s, run }
}
const sent: Outcome = { status: "sent", recipient_name: "Ann Lee", recipient_phone: "972500000000", body: "Hi Ann" }

test("a result, sent or failed, pings schedules + credits + limits", async () => {
    for (const outcome of [sent, { status: "failed", error: "x" }] as Outcome[]) {
        const { s, run } = await due()
        await recordResult(run, outcome)
        expect(storesOf(s.user_id)).toEqual(["credits", "limits", "schedules"])
    }
})

test("marking a run missed pings schedules", async () => {
    const s = await seedSchedule({ runAt: new Date(Date.now() - 2 * H) })
    seen = []
    await markMissed(new Date())
    expect(storesOf(s.user_id)).toEqual(["schedules"])
})

test("a throwing push spy never breaks recording a result", async () => {
    const { s, run } = await due()
    setPushSpy(() => {
        throw new Error("spy boom")
    })
    const logged = spyOn(console, "error").mockImplementation(() => {})
    try {
        await recordResult(run, sent)
    } finally {
        logged.mockRestore()
        setPushSpy((u, stores) => void seen.push([u, stores]))
    }
    expect(await db.selectFrom("sent").select("status").where("user_id", "=", s.user_id).execute()).toEqual([{ status: "sent" }])
})

test("contacts: add pings contacts; edit and delete also ping schedules; failed writes ping nothing", async () => {
    const s = await seedSchedule()
    seen = []
    const c = await addContact(s.user_id, { first_name: "Z", phone: phone() })
    expect(storesOf(s.user_id)).toEqual(["contacts"])
    seen = []
    await editContact(s.user_id, { contact_id: c.contact_id, first_name: "Y", phone: phone() })
    expect(storesOf(s.user_id)).toEqual(["contacts", "schedules"])
    seen = []
    await deleteContact(s.user_id, { contact_id: c.contact_id })
    expect(storesOf(s.user_id)).toEqual(["contacts", "schedules"])
    seen = []
    await expect(deleteContact(s.user_id, { contact_id: 999999999 })).rejects.toThrow()
    none(s.user_id)
})

test("templates: add pings templates; edit, image set/delete and delete also ping schedules", async () => {
    const s = await seedSchedule()
    seen = []
    const t = await addTemplate(s.user_id, { name: "n", body: "hi", lang: "en" }, "http://x")
    expect(storesOf(s.user_id)).toEqual(["templates"])
    seen = []
    await editTemplate(s.user_id, { template_id: t.template_id, name: "n2", body: "hello" })
    expect(storesOf(s.user_id)).toEqual(["schedules", "templates"])
    seen = []
    const png = (await sharp({ create: { width: 40, height: 40, channels: 3, background: "#25D366" } }).png().toBuffer()).toString("base64")
    await setTemplateImage(s.user_id, { template_id: t.template_id, image_base64: png })
    expect(storesOf(s.user_id)).toEqual(["schedules", "templates"])
    seen = []
    await deleteTemplateImage(s.user_id, { template_id: t.template_id })
    expect(storesOf(s.user_id)).toEqual(["schedules", "templates"])
    seen = []
    await deleteTemplate(s.user_id, { template_id: t.template_id })
    expect(storesOf(s.user_id)).toEqual(["schedules", "templates"])
})

test("schedules: add, edit and delete ping schedules only", async () => {
    const s = await seedSchedule()
    seen = []
    const input = { device_id: s.device_id, contact_id: s.contact_id, template_id: s.template_id, title: "yearly", dtstart: "2031-05-05T09:00:00", rrule: "FREQ=YEARLY" }
    const added = await addSchedule(s.user_id, input)
    expect(storesOf(s.user_id)).toEqual(["schedules"])
    seen = []
    await editSchedule(s.user_id, { ...input, schedule_id: added.schedule_id, title: "renamed" })
    expect(storesOf(s.user_id)).toEqual(["schedules"])
    seen = []
    await deleteSchedule(s.user_id, { schedule_id: added.schedule_id })
    expect(storesOf(s.user_id)).toEqual(["schedules"])
    seen = []
    await expect(deleteSchedule(s.user_id, { schedule_id: 999999999 })).rejects.toThrow()
    none(s.user_id)
})

test("sendMessage pings nothing by itself (nothing on the dashboard shows it)", async () => {
    const s = await seedSchedule()
    seen = []
    await sendMessage(s.user_id, { device_id: s.device_id, contact_id: s.contact_id, message: "hi" })
    none(s.user_id)
})

test("credits: gifts and free signup credits ping credits + credit_packs (nothing is resumed)", async () => {
    const u = await makeUser()
    seen = []
    await grantCredits(u.user_id, 5)
    expect(storesOf(u.user_id)).toEqual(["credit_packs", "credits"])
    const fresh = await db.insertInto("users").values({ email: `test-${crypto.randomUUID()}@example.invalid` }).returning("user_id").executeTakeFirstOrThrow()
    seen = []
    try {
        expect(await grantFreeCredits(fresh.user_id)).toBe(true)
        expect(storesOf(fresh.user_id)).toEqual(["credit_packs", "credits"])
        seen = []
        expect(await grantFreeCredits(fresh.user_id)).toBe(false)
        none(fresh.user_id)
    } finally {
        await db.deleteFrom("users").where("user_id", "=", fresh.user_id).execute()
    }
})

const payment = (user_id: number, sku: "credits_100" | "contacts_50") => ({
    type: "payment.succeeded",
    data: { payment_id: "pay_" + crypto.randomUUID(), metadata: { user_id: String(user_id) }, product_cart: [{ product_id: config.dodo.products.test[sku]!, quantity: 1 }] },
})

test("payments and refunds: a credit pack pings credits + credit_packs, an add-on pings limits (and both ping the message footer: credits, schedules)", async () => {
    const u = await makeUser()
    seen = []
    const pack = payment(u.user_id, "credits_100")
    await handleDodoEvent(pack as never)
    expect(storesOf(u.user_id)).toEqual(expect.arrayContaining(["credit_packs", "credits"]))
    expect(storesOf(u.user_id)).not.toContain("limits")
    seen = []
    await handleDodoEvent({ type: "refund.succeeded", data: { payment_id: pack.data.payment_id } } as never)
    expect(storesOf(u.user_id)).toEqual(["credit_packs", "credits", "schedules"])
    seen = []
    const addon = payment(u.user_id, "contacts_50")
    await handleDodoEvent(addon as never)
    expect(storesOf(u.user_id)).toEqual(["credits", "limits", "schedules"])
    seen = []
    await handleDodoEvent({ type: "refund.succeeded", data: { payment_id: addon.data.payment_id } } as never)
    expect(storesOf(u.user_id)).toEqual(["credits", "limits", "schedules"])
    seen = []
    await handleDodoEvent({ type: "refund.succeeded", data: { payment_id: addon.data.payment_id } } as never) // replay
    none(u.user_id)
})

test("setTimezone pings me and schedules; an invalid timezone pings nothing", async () => {
    const u = await makeUser()
    seen = []
    await setTimezone(u.user_id, { timezone: "Asia/Tokyo" })
    expect(storesOf(u.user_id)).toEqual(["me", "schedules"])
    seen = []
    await expect(setTimezone(u.user_id, { timezone: "Not/AZone" })).rejects.toThrow()
    none(u.user_id)
})

test("pausing schedules pings schedules", async () => {
    const s = await seedSchedule()
    seen = []
    await pauseAll(s.user_id)
    expect(storesOf(s.user_id)).toEqual(["schedules"])
})

test("a planner run pings schedules once per user, however many schedules it planned", async () => {
    const s = await seedSchedule({ dtstart: new Date(Date.now() + 2 * 3600_000) })
    await seedSchedule({ user_id: s.user_id, dtstart: new Date(Date.now() + 3 * 3600_000) })
    seen = []
    await planAll(new Date(), { userId: s.user_id })
    expect(seen.filter(([u]) => u === s.user_id)).toEqual([[s.user_id, ["schedules"]]])
})

test("a device WhatsApp logs out pings devices and onboarding (back to pairing; only on the paired → unpaired transition)", async () => {
    const s = await seedSchedule()
    seen = []
    await markDeviceLoggedOut(s.device_id)
    expect(storesOf(s.user_id)).toEqual(["devices", "onboarding"])
    seen = []
    await markDeviceLoggedOut(s.device_id)
    none(s.user_id)
})

const dashCall = (user_id: number, method: string, path: string, body?: unknown) =>
    app.request(path, { method, headers: { cookie: cookieFor(user_id), "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) })

test("devices over JSON: create pings devices; rename and delete also ping schedules; failed writes ping nothing", async () => {
    const u = await makeUser()
    seen = []
    const dev = (await (await dashCall(u.user_id, "POST", "/dash/devices", { name: "Phone" })).json()) as { device_id: number }
    expect(storesOf(u.user_id)).toEqual(["devices"])
    seen = []
    await dashCall(u.user_id, "PUT", `/dash/devices/${dev.device_id}`, { name: "Work" })
    expect(storesOf(u.user_id)).toEqual(["devices", "groups", "schedules"])
    seen = []
    await dashCall(u.user_id, "DELETE", `/dash/devices/${dev.device_id}`)
    expect(storesOf(u.user_id)).toEqual(["devices", "groups", "onboarding", "schedules"])
    seen = []
    expect((await dashCall(u.user_id, "POST", "/dash/devices", { name: "" })).status).toBe(400)
    expect((await dashCall(u.user_id, "DELETE", "/dash/devices/999999999")).status).toBe(404)
    none(u.user_id)
})

test("disconnecting an app pings apps", async () => {
    const u = await makeUser()
    await bearerFor(u.user_id)
    const [a] = await getApps(u.user_id)
    seen = []
    await dashCall(u.user_id, "DELETE", `/dash/apps/${a!.client_id}`)
    expect(storesOf(u.user_id)).toEqual(["apps"])
})
