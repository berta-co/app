// The removal link: attached on request, confirmed by the recipient, and from then on nothing is sent to that number.
import { expect, test } from "bun:test"
import { db } from "../db"
import { addSchedule, addSchedules, editSchedule, listSchedules, sendMessage, setScheduleActive } from "./api"
import app from "./app"
import { grantCredits } from "./credits"
import { planAll } from "./planning"
import { OPTED_OUT_ERROR, RecipientOptedOutError, removalToken, verifyRemovalToken } from "./removals"
import { recordResult } from "./runs"
import { resolve, type Run } from "./should-send"
import { seedRun, seedSchedule } from "./test-seed"
import { cookieFor } from "./test-util"

const phone = () => `9${Math.floor(100_000_000 + Math.random() * 899_999_999)}`

/** A schedule whose device has its own number (what the removal token and the block are about). */
async function seed(opts: { removal_link?: boolean; user_id?: number; sender?: string; runAt?: Date } = {}) {
    const s = await seedSchedule({ user_id: opts.user_id, rrule: "FREQ=DAILY" })
    const run_id = await seedRun(s, opts.runAt ?? new Date())
    const sender = opts.sender ?? phone()
    await db.updateTable("devices").set({ phone_number: sender }).where("device_id", "=", s.device_id).execute()
    if (opts.removal_link ?? true) await db.updateTable("schedules").set({ removal_link: true }).where("schedule_id", "=", s.schedule_id).execute()
    const contact = await db.selectFrom("contacts").select("phone").where("contact_id", "=", s.contact_id).executeTakeFirstOrThrow()
    return { ...s, run_id, sender, phone: contact.phone }
}
type Seed = Awaited<ReturnType<typeof seed>>
const spec = (s: Seed) => ({ title: "x", device_id: s.device_id, contact_id: s.contact_id, template_id: s.template_id, dtstart: "2099-01-01T09:00", rrule: "FREQ=DAILY" })
const runOf = async (s: Seed): Promise<Run> => {
    const { at } = await db.selectFrom("run_at").select("at").where("run_at_id", "=", s.run_id).executeTakeFirstOrThrow()
    return { run_id: s.run_id, user_id: s.user_id, schedule_id: s.schedule_id, device_id: s.device_id, at }
}
/** The text the worker would send for the seeded run; undefined when it is refused (and then recorded as failed). */
const messageOf = async (s: Seed) => (await resolve(await runOf(s)))?.text
const pathIn = (message: string) => new URL(message.match(/https:\/\/\S+\/stop\/\S+/)![0]).pathname
const removals = (user_id: number) => db.selectFrom("removals").selectAll().where("user_id", "=", user_id).execute()
const confirm = async (s: Seed) => app.request(pathIn((await messageOf(s))!), { method: "POST" })
const row = (s: Seed) => db.selectFrom("schedules").select(["active"]).where("schedule_id", "=", s.schedule_id).executeTakeFirstOrThrow()
const queued = (s: Seed) => db.selectFrom("run_at").select("run_at_id").where("schedule_id", "=", s.schedule_id).execute()
const resultOf = (run_at_id: number) => db.selectFrom("sent").select(["status", "error"]).where("run_at_id", "=", run_at_id).executeTakeFirst()

test("a token carries who is asked to stop, and cannot be altered", () => {
    const claims = { user_id: 7, sender_phone: "972501234567", phone: "972521234567" }
    const token = removalToken(claims)
    expect(verifyRemovalToken(token)).toEqual(claims)
    expect(token.length).toBeLessThan(50)
    expect(verifyRemovalToken(token.slice(0, -1) + (token.endsWith("A") ? "B" : "A"))).toBeNull()
    expect(verifyRemovalToken((token.startsWith("A") ? "B" : "A") + token.slice(1))).toBeNull()
    expect(verifyRemovalToken("nonsense")).toBeNull()
})

test("the link is added only when asked for, before the footer", async () => {
    const plain = await seed({ removal_link: false })
    const linked = await seed()
    expect(await messageOf(plain)).toBe("Hi Ann\n\nberta.co")
    expect(await messageOf(linked)).toMatch(/^Hi Ann\n\nTo stop receiving these messages: https:\/\/berta\.co\/stop\/[\w-]+\n\nberta\.co$/)
})

test("the removal line is in the template's language, whatever the text looks like", async () => {
    for (const [lang, body, line] of [
        ["he", "Happy birthday {{first_name}}", "להפסקת קבלת ההודעות האלה: https://berta.co/stop/"],
        ["en", "מזל טוב {{first_name}}", "To stop receiving these messages: https://berta.co/stop/"],
        ["es", "Happy birthday {{first_name}}", "Para dejar de recibir estos mensajes: https://berta.co/stop/"],
    ] as const) {
        const s = await seed()
        await db.updateTable("templates").set({ body, lang }).where("template_id", "=", s.template_id).execute()
        expect(await messageOf(s)).toContain(line)
        expect((await listSchedules(s.user_id))[0]!.message).toContain(`${line}…`) // the preview too
    }
})

test("new schedules have no removal link by default; an edit that does not mention it keeps it", async () => {
    const s = await seed({ removal_link: false })
    const added = await addSchedule(s.user_id, spec(s))
    expect(added.removal_link).toBe(false)
    expect(added.message).not.toContain("/stop/")
    const edited = await editSchedule(s.user_id, { ...spec(s), schedule_id: added.schedule_id, removal_link: true })
    expect(edited.removal_link).toBe(true)
    expect(edited.message).toContain("https://berta.co/stop/…") // a preview never holds a working link
    expect((await editSchedule(s.user_id, { ...spec(s), schedule_id: added.schedule_id, title: "y" })).removal_link).toBe(true)
    const put = await app.request(`/api/schedule/${added.schedule_id}`, { method: "PUT", headers: { cookie: cookieFor(s.user_id), "content-type": "application/json" }, body: JSON.stringify({ ...spec(s), title: "z" }) })
    expect(((await put.json()) as { removal_link: boolean }).removal_link).toBe(true)
})

test("opening the link changes nothing (chat apps fetch links); confirming blocks the number and drops the pending runs", async () => {
    const s = await seed()
    const path = pathIn((await messageOf(s))!)
    // A run with a result stays.
    const done = await seedRun(s, new Date(Date.now() - 86_400_000))
    await db.insertInto("sent").values({ run_at_id: done, user_id: s.user_id, status: "sent" }).execute()
    const page = await app.request(path)
    expect(page.status).toBe(200)
    expect(await page.text()).toContain(`+${s.sender}`)
    expect(await removals(s.user_id)).toHaveLength(0)
    expect(await queued(s)).toHaveLength(2)

    for (let i = 0; i < 2; i++) expect((await app.request(path, { method: "POST" })).status).toBe(200)
    expect(await removals(s.user_id)).toMatchObject([{ phone: s.phone, sender_phone: s.sender }])
    expect(await row(s)).toEqual({ active: false })
    expect(await queued(s)).toEqual([{ run_at_id: done }])
    expect((await listSchedules(s.user_id)).find((x) => x.schedule_id === s.schedule_id)!.opted_out).toBe(true)
    expect(await (await app.request(path)).text()).not.toContain("<form")
})

test("a bad link is not found and writes nothing", async () => {
    expect((await app.request("/stop/forged")).status).toBe(404)
    expect((await app.request("/stop/forged", { method: "POST" })).status).toBe(404)
})

test("after a removal nothing can be scheduled, resumed or sent to that number", async () => {
    const s = await seed()
    await confirm(s)
    await expect(addSchedule(s.user_id, spec(s))).rejects.toThrow(RecipientOptedOutError)
    await expect(editSchedule(s.user_id, { ...spec(s), schedule_id: s.schedule_id })).rejects.toThrow(RecipientOptedOutError)
    await expect(setScheduleActive(s.user_id, { schedule_id: s.schedule_id, active: true })).rejects.toThrow(RecipientOptedOutError)
    await expect(sendMessage(s.user_id, { device_id: s.device_id, contact_id: s.contact_id, message: "hi" })).rejects.toThrow(RecipientOptedOutError)
    const batch = await addSchedules(s.user_id, { schedules: [spec(s)] })
    expect(batch.created).toHaveLength(0)
    expect(batch.invalid[0]!.error).toContain("asked to stop")
    const web = await app.request("/api/schedule", { method: "POST", headers: { cookie: cookieFor(s.user_id), "content-type": "application/json" }, body: JSON.stringify(spec(s)) })
    expect(web.status).toBe(409)
    expect(await web.json()).toEqual({ error: "recipient_opted_out" })
    // Adding credits resumes nothing.
    await grantCredits(s.user_id, 10)
    expect((await row(s)).active).toBe(false)
})

test("the block follows the number: re-added contacts and other devices of the user stay blocked", async () => {
    const s = await seed()
    await confirm(s)
    await db.deleteFrom("contacts").where("contact_id", "=", s.contact_id).execute()
    const other = await seed({ user_id: s.user_id, removal_link: false })
    await db.updateTable("contacts").set({ phone: s.phone }).where("contact_id", "=", other.contact_id).execute()
    await expect(addSchedule(s.user_id, spec(other))).rejects.toThrow(RecipientOptedOutError)
    // A run that was planned before the contact got this number is not sent either: it is recorded as failed.
    expect(await messageOf(other)).toBeUndefined()
    expect(await resultOf(other.run_id)).toEqual({ status: "failed", error: OPTED_OUT_ERROR })
})

test("the same sender number on another account is blocked; other senders and recipients are not", async () => {
    const s = await seed()
    const same = await seed({ sender: s.sender, removal_link: false })
    const stranger = await seed({ removal_link: false })
    for (const x of [same, stranger]) await db.updateTable("contacts").set({ phone: s.phone }).where("contact_id", "=", x.contact_id).execute()
    const unrelated = await seed({ user_id: s.user_id, removal_link: false })
    await confirm(s)
    expect((await row(same)).active).toBe(false)
    await expect(addSchedule(same.user_id, spec(same))).rejects.toThrow(RecipientOptedOutError)
    expect((await row(stranger)).active).toBe(true)
    await addSchedule(stranger.user_id, spec(stranger))
    expect((await row(unrelated)).active).toBe(true)
    await addSchedule(s.user_id, spec(unrelated))
})

test("the planner leaves an opted-out schedule alone", async () => {
    const s = await seed()
    await confirm(s)
    await db.updateTable("schedules").set({ active: true }).where("schedule_id", "=", s.schedule_id).execute()
    await planAll(new Date(), { userId: s.user_id })
    expect(await queued(s)).toHaveLength(0)
})

test("the run keeps the message as it was sent, link included", async () => {
    const s = await seed()
    const message = (await resolve(await runOf(s)))!
    await recordResult(s, { status: "sent", recipient_name: message.recipient_name, recipient_phone: message.to, body: message.text })
    const run = await db.selectFrom("run_at").select("body").where("run_at_id", "=", s.run_id).executeTakeFirstOrThrow()
    expect(run.body).toBe(message.text)
    expect(run.body).toContain("/stop/")
})

test("the removal outlives its user", async () => {
    const s = await seed()
    await confirm(s)
    await db.deleteFrom("users").where("user_id", "=", s.user_id).execute()
    const left = await db.selectFrom("removals").select("user_id").where("sender_phone", "=", s.sender).execute()
    expect(left).toEqual([{ user_id: null }])
    await db.deleteFrom("removals").where("sender_phone", "=", s.sender).execute()
})
