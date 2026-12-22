import { afterAll, expect, setDefaultTimeout, test } from "bun:test"
import { config } from "../config"
import { db } from "../db"
import { sweepMedia } from "../job/media-sweep"
import { sendMetaFunnel } from "../job/meta"
import app from "./app"
import { GREETING_DESIGNS, GREETING_OCCASIONS, greetingImage, greetingWhen, suggestOccasion } from "./greeting-options"
import { langs, LANGS } from "./i18n/langs"
import { mediaKey, type Space } from "./media"
import { getBalance } from "./quota"
import { setMeta } from "./meta"
import { currentStep, OnboardingStep, recordStep } from "./onboarding"
import { setPostHog } from "./posthog"
import { cookieFor, makeUser, quietConsole } from "./test-util"
import { setWorkerUrl } from "./worker-client"

quietConsole()
setDefaultTimeout(60_000)

const worker = Bun.serve({
    port: 0,
    fetch: (req) => {
        const path = new URL(req.url).pathname
        if (path === "/v1/groups") return Response.json({ groups: [{ wa_id: "123@g.us", name: "Family", can_send: true }, { wa_id: "456@g.us", name: "Announcements", can_send: false }, { wa_id: "789@g.us", name: "Old friends", can_send: true }] })
        return Response.json(path === "/v1/groups/icon" ? { url: null } : { ok: true })
    },
})
setWorkerUrl(`http://localhost:${worker.port}`)
const events: { event: string; properties: Record<string, unknown> }[] = []
setPostHog((async (_url: unknown, init: RequestInit) => {
    events.push(JSON.parse(init.body as string))
    return new Response()
}) as unknown as typeof fetch)
afterAll(() => {
    setWorkerUrl()
    worker.stop(true)
    setPostHog(null)
})

const BROWSER = "Mozilla/5.0 (X11; Linux x86_64) Chrome/140.0 Safari/537.36"
const call = (user_id: number, path: string, body?: unknown) =>
    app.request(`/dash/onboarding${path}`, {
        method: body === undefined ? "GET" : "POST",
        headers: { "content-type": "application/json", origin: "http://localhost", cookie: cookieFor(user_id), "accept-language": "en", "user-agent": BROWSER, "cf-connecting-ip": "203.0.113.7", "cf-ipcountry": "IL" },
        body: body === undefined ? undefined : JSON.stringify(body),
    })

/** A user who answered the questionnaire with `want` and has a paired device. */
async function ready(want: string[] = ["holidays"]) {
    const { user_id } = await makeUser()
    await recordStep(user_id, OnboardingStep.Questionnaire)
    await db.insertInto("onboarding_answers").values({ user_id, question: "want", survey_id: 1, answer: { options: want } }).execute()
    await db.insertInto("devices").values({ user_id, name: "P", phone_number: "972501234567", paired: true }).execute()
    return user_id
}
const addContact = async (user_id: number) =>
    (await db.insertInto("contacts").values({ user_id, first_name: "Dana", phone: "972541112222" }).returning("contact_id").executeTakeFirstOrThrow()).contact_id
const choose = async (user_id: number, occasion: string, design: string) => {
    await call(user_id, "/greeting/occasion", { occasion })
    await call(user_id, "/greeting/design", { design })
}

test("who gets the greeting step: birthdays or holidays, after pairing, until a greeting is scheduled", async () => {
    expect(await currentStep(await ready(["holidays"]))).toBe("greeting")
    expect(await currentStep(await ready(["birthdays", "business"]))).toBe("greeting")
    expect(await currentStep(await ready(["reminders"]))).toBe("test")
})

test("nobody who finished onboarding is gated again, and someone with a schedule already is not asked", async () => {
    const done = await ready()
    await recordStep(done, OnboardingStep.TestSent)
    await recordStep(done, OnboardingStep.Done)
    expect(await currentStep(done)).toBe("done")

    const has = await ready()
    const contact_id = await addContact(has)
    const t = await db.insertInto("templates").values({ user_id: has, name: "n", body: "b", lang: "en" }).returning("template_id").executeTakeFirstOrThrow()
    const d = await db.selectFrom("devices").select("device_id").where("user_id", "=", has).executeTakeFirstOrThrow()
    await db.insertInto("schedules").values({ user_id: has, contact_id, device_id: d.device_id, template_id: t.template_id, dtstart: "2030-01-01T09:00:00", rrule: "FREQ=YEARLY" }).execute()
    expect(await currentStep(has)).toBe("test")
})

test("the suggestion follows the answers and the calendar", () => {
    expect(suggestOccasion(["holidays"], "2026-12-22T10:00:00")).toBe("christmas")
    expect(suggestOccasion(["holidays", "birthdays"], "2026-12-24T23:59:00")).toBe("christmas")
    expect(suggestOccasion(["holidays"], "2026-12-25T00:00:00")).toBe("newyear")
    expect(suggestOccasion(["birthdays"], "2026-12-22T10:00:00")).toBe("birthday")
    expect(suggestOccasion(["birthdays", "holidays"], "2027-03-01T10:00:00")).toBe("birthday")
    expect(suggestOccasion(["holidays"], "2027-03-01T10:00:00")).toBe("christmas")
})

test("the next time of each occasion, every year", () => {
    const now = "2026-12-22T10:00:00"
    expect(greetingWhen("christmas", { time: "00:00" }, now)).toEqual({ dtstart: "2026-12-25T00:00:00", rrule: "FREQ=YEARLY;BYMONTH=12;BYMONTHDAY=25" })
    expect(greetingWhen("newyear", { time: "00:00" }, now)).toEqual({ dtstart: "2027-01-01T00:00:00", rrule: "FREQ=YEARLY;BYMONTH=1;BYMONTHDAY=1" })
    expect(greetingWhen("birthday", { time: "09:00", month: 3, day: 3 }, now)).toEqual({ dtstart: "2027-03-03T09:00:00", rrule: "FREQ=YEARLY;BYMONTH=3;BYMONTHDAY=3" })
    // Today but later is this year; 29 February goes out on the last day of February.
    expect(greetingWhen("birthday", { time: "18:00", month: 12, day: 22 }, now)?.dtstart).toBe("2026-12-22T18:00:00")
    expect(greetingWhen("birthday", { time: "09:00", month: 2, day: 29 }, now)).toEqual({ dtstart: "2027-02-28T09:00:00", rrule: "FREQ=YEARLY;BYMONTH=2;BYMONTHDAY=-1" })
    expect(greetingWhen("birthday", { time: "09:00", month: 4, day: 31 }, now)).toBeNull()
    expect(greetingWhen("birthday", { time: "09:00" }, now)).toBeNull()
    expect(greetingWhen("christmas", { time: "25:00" }, now)).toBeNull()
})

test("every occasion has two designs, with a text in every language", () => {
    for (const occasion of GREETING_OCCASIONS) {
        expect(GREETING_DESIGNS[occasion]).toHaveLength(2)
        for (const design of GREETING_DESIGNS[occasion])
            for (const lang of LANGS) {
                const { body, groupBody } = langs[lang].dash.onboarding.greeting.templates[design]!
                expect(body).toContain("{{first_name}}")
                // A group's name would fill a placeholder.
                expect(groupBody).not.toContain("{{")
            }
    }
})

test("occasion, design, contact and time end with a yearly schedule from the chosen template, and the onboarding is done", async () => {
    const u = await ready(["holidays"])
    const state = async () => (await (await call(u, "/greeting")).json()) as { occasion: string | null; design: string | null; suggested: string; contacts: unknown[] }
    expect(await state()).toMatchObject({ occasion: null, design: null, contacts: [] })
    await choose(u, "newyear", "newyear_fireworks")
    expect(await state()).toMatchObject({ occasion: "newyear", design: "newyear_fireworks" })
    const reply = await call(u, "/greeting/contact", { first_name: "Dana", phone: "+972 54 111 2222" })
    expect([reply.status, reply.status === 200 ? "" : await reply.clone().text()]).toEqual([200, ""])
    const added = (await reply.json()) as { contact_id: number }
    const res = await call(u, "/greeting/schedule", { contact_ids: [added.contact_id], time: "00:00" })
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ step: "done", dtstart: expect.stringMatching(/-01-01T00:00:00$/) })

    const s = await db.selectFrom("schedules").innerJoin("templates", "templates.template_id", "schedules.template_id").innerJoin("media", "media.template_id", "templates.template_id").select(["schedules.rrule", "templates.body", "templates.lang", "templates.created_at", "media.hash", "media.type"]).where("schedules.user_id", "=", u).executeTakeFirstOrThrow()
    expect(s).toMatchObject({ rrule: "FREQ=YEARLY;BYMONTH=1;BYMONTHDAY=1", body: langs.en.dash.onboarding.greeting.templates.newyear_fireworks!.body, lang: "en", ...greetingImage("newyear_fireworks") })
    expect(s.created_at).not.toBeNull()
    for (const step of [OnboardingStep.GreetingOccasion, OnboardingStep.GreetingTemplate, OnboardingStep.GreetingContact, OnboardingStep.GreetingScheduled, OnboardingStep.Done])
        expect(await db.selectFrom("onboarding_steps").select("step").where("user_id", "=", u).where("step", "=", step).executeTakeFirst()).toBeDefined()
})

test("each interaction reaches PostHog", async () => {
    const u = await ready(["birthdays"])
    events.length = 0
    await choose(u, "birthday", "birthday_cake")
    await call(u, "/greeting/google", {})
    const contact_id = await addContact(u)
    await call(u, "/greeting/schedule", { contact_ids: [contact_id], time: "09:00", month: 3, day: 3 })
    const steps = events.filter((e) => e.event === "onboarding_step").map((e) => e.properties)
    expect(steps.map((p) => p.step)).toEqual(["greeting_occasion", "greeting_template", "greeting_google", "greeting_contact", "greeting_scheduled"])
    expect(steps[0]).toMatchObject({ occasion: "birthday", suggested: "birthday" })
    expect(steps[1]).toMatchObject({ design: "birthday_cake" })
    expect(events.some((e) => e.event === "onboarding_done")).toBe(true)
})

test("a second submit schedules nothing more", async () => {
    const u = await ready()
    await choose(u, "christmas", "christmas_tree")
    const contact_id = await addContact(u)
    const both = await Promise.all([1, 2].map(() => call(u, "/greeting/schedule", { contact_ids: [contact_id], time: "00:00" })))
    expect(both.map((r) => r.status).sort()).toEqual([200, 409])
    expect(await db.selectFrom("schedules").select("schedule_id").where("user_id", "=", u).execute()).toHaveLength(1)
    expect(await db.selectFrom("templates").select("template_id").where("user_id", "=", u).execute()).toHaveLength(1)
})

test("refused: a design of another occasion, another user's contact, no choice yet; nothing is left behind", async () => {
    const u = await ready()
    const other = await addContact(await ready())
    expect((await call(u, "/greeting/schedule", { contact_ids: [other], time: "00:00" })).status).toBe(409)
    await call(u, "/greeting/occasion", { occasion: "christmas" })
    expect((await call(u, "/greeting/design", { design: "birthday_cake" })).status).toBe(400)
    await call(u, "/greeting/design", { design: "christmas_tree" })
    expect((await call(u, "/greeting/schedule", { contact_ids: [other], time: "00:00" })).status).toBe(404)
    expect(await db.selectFrom("templates").select("template_id").where("user_id", "=", u).execute()).toHaveLength(0)
    expect(await currentStep(u)).toBe("greeting")
    // Not on the greeting step: nothing to write.
    expect((await call(await ready(["reminders"]), "/greeting/occasion", { occasion: "christmas" })).status).toBe(409)
})

test("Meta hears of each greeting step once, by name only", async () => {
    const sent: string[] = []
    setMeta((async (_url: unknown, init: RequestInit) => {
        sent.push(...(JSON.parse(init.body as string).data as { event_name: string }[]).map((d) => d.event_name))
        return new Response("{}")
    }) as unknown as typeof fetch)
    const u = await ready()
    await db.insertInto("meta_users").values({ user_id: u, fbc: null, user_agent: BROWSER }).execute()
    await choose(u, "christmas", "christmas_snow")
    await call(u, "/greeting/google", {})
    await call(u, "/greeting/groups", {})
    await call(u, "/greeting/schedule", { contact_ids: [await addContact(u)], time: "00:00" })
    await sendMetaFunnel()
    setMeta(null)
    for (const name of ["OnboardingGreetingOccasion", "OnboardingGreetingTemplate", "OnboardingGreetingContact", "OnboardingGreetingScheduled", "OnboardingGreetingGoogle", "OnboardingGreetingGroups"]) expect(sent).toContain(name)
})

test("the sweeper keeps the greeting pictures before anyone uses them", async () => {
    const keys = [config.media.welcome, ...GREETING_OCCASIONS.flatMap((o) => GREETING_DESIGNS[o].map(greetingImage))].map(mediaKey)
    const space = { list: async () => keys.map((key) => ({ key, lastModified: new Date(0) })), delete: async () => {} } as unknown as Space
    expect((await sweepMedia(new Date(), space)).deleted).toEqual([])
})

test("a greeting to WhatsApp groups: all are listed for free, and each one picked gets the wording without a name", async () => {
    const u = await ready()
    await call(u, "/greeting/occasion", { occasion: "newyear" })
    const balance = await getBalance(u)
    const fetched = (await (await call(u, "/greeting/groups", {})).json()) as { groups: { name: string; token: string }[] }
    // Only the groups the number may write to, and nothing charged.
    expect(fetched.groups.map((g) => g.name)).toEqual(["Family", "Old friends"])
    expect(await getBalance(u)).toBe(balance)
    const { group_ids } = (await (await call(u, "/greeting/group", { tokens: fetched.groups.map((g) => g.token) })).json()) as { group_ids: number[] }
    expect(group_ids).toHaveLength(2)
    await call(u, "/greeting/design", { design: "newyear_toast" })
    events.length = 0
    const res = await call(u, "/greeting/schedule", { group_ids, time: "00:00" })
    expect(await res.json()).toMatchObject({ step: "done", count: 2 })

    const rows = await db.selectFrom("group_schedules").innerJoin("templates", "templates.template_id", "group_schedules.template_id").select(["group_schedules.group_id", "templates.body"]).where("group_schedules.user_id", "=", u).orderBy("group_schedules.group_id").execute()
    expect(rows).toEqual(group_ids.toSorted((a, b) => a - b).map((group_id) => ({ group_id, body: langs.en.dash.onboarding.greeting.templates.newyear_toast!.groupBody })))
    expect(events.find((e) => e.properties.step === "greeting_scheduled")!.properties).toMatchObject({ recipient: "group" })
    expect(await db.selectFrom("onboarding_steps").select("step").where("user_id", "=", u).where("step", "=", OnboardingStep.GreetingGroup).executeTakeFirst()).toBeDefined()
    expect(await currentStep(u)).toBe("done")
})

test("another user's group is refused, and one recipient is needed", async () => {
    const u = await ready()
    const other = await ready()
    await choose(u, "christmas", "christmas_tree")
    const device = await db.selectFrom("devices").select("device_id").where("user_id", "=", other).executeTakeFirstOrThrow()
    const g = await db.insertInto("groups").values({ user_id: other, device_id: device.device_id, wa_id: "9@g.us", name: "Theirs" }).returning("group_id").executeTakeFirstOrThrow()
    expect((await call(u, "/greeting/schedule", { group_ids: [g.group_id], time: "00:00" })).status).toBe(404)
    expect((await call(u, "/greeting/schedule", { time: "00:00" })).status).toBe(400)
    expect((await call(u, "/greeting/schedule", { group_ids: [g.group_id], contact_ids: [await addContact(u)], time: "00:00" })).status).toBe(400)
})

test("contacts imported from Google are all scheduled, each with their name; a birthday is one person's", async () => {
    const u = await ready()
    const insert = async (phone: string) => (await db.insertInto("contacts").values({ user_id: u, first_name: "C", phone }).returning("contact_id").executeTakeFirstOrThrow()).contact_id
    const old = await insert("972500000001")
    const state = async () => (await (await call(u, "/greeting")).json()) as { imported: number[] }
    await choose(u, "christmas", "christmas_tree")
    expect((await state()).imported).toEqual([])
    await Bun.sleep(5)
    await call(u, "/greeting/google", {})
    const ids = [await insert("972500000002"), await insert("972500000003")]
    // A second visit to Google does not forget the first import.
    await call(u, "/greeting/google", {})
    expect((await state()).imported).toEqual(ids)

    await call(u, "/greeting/occasion", { occasion: "birthday" })
    await call(u, "/greeting/design", { design: "birthday_cake" })
    expect((await call(u, "/greeting/schedule", { contact_ids: ids, time: "09:00", month: 3, day: 3 })).status).toBe(400)

    await choose(u, "christmas", "christmas_tree")
    expect((await call(u, "/greeting/schedule", { contact_ids: [...ids, 999999999], time: "00:00" })).status).toBe(404)
    const res = await call(u, "/greeting/schedule", { contact_ids: ids, time: "00:00" })
    expect(await res.json()).toMatchObject({ step: "done", count: 2 })
    const rows = await db.selectFrom("schedules").select(["contact_id", "template_id"]).where("user_id", "=", u).orderBy("contact_id").execute()
    expect(rows.map((r) => r.contact_id)).toEqual(ids)
    expect(rows.map((r) => r.contact_id)).not.toContain(old)
    expect(new Set(rows.map((r) => r.template_id)).size).toBe(1)
})

const readyToSchedule = async () => {
    const u = await ready()
    await choose(u, "christmas", "christmas_tree")
    return { u, contact_id: await addContact(u) }
}

test("the message can be edited before scheduling; the picture stays", async () => {
    const { u, contact_id } = await readyToSchedule()
    const res = await call(u, "/greeting/schedule", { contact_ids: [contact_id], time: "00:00", body: "  Ho ho, {{first_name}}!  " })
    expect(res.status).toBe(200)
    const t = await db.selectFrom("templates").innerJoin("media", "media.template_id", "templates.template_id").select(["templates.body", "media.hash"]).where("templates.user_id", "=", u).executeTakeFirstOrThrow()
    expect(t).toEqual({ body: "Ho ho, {{first_name}}!", hash: greetingImage("christmas_tree").hash })
})

test("an empty message or an unknown placeholder is refused and nothing is left behind", async () => {
    const { u, contact_id } = await readyToSchedule()
    for (const body of ["   ", "Hi {{nickname}}", "x".repeat(5000), 7])
        expect((await call(u, "/greeting/schedule", { contact_ids: [contact_id], time: "00:00", body })).status).toBe(400)
    expect(await db.selectFrom("templates").select("template_id").where("user_id", "=", u).execute()).toHaveLength(0)
    expect(await currentStep(u)).toBe("greeting")
})

test("the greeting step can be skipped to the dashboard, once and only from that step", async () => {
    const u = await ready()
    events.length = 0
    const res = await call(u, "/greeting/skip", {})
    expect(await res.json()).toEqual({ step: "done" })
    expect(await currentStep(u)).toBe("done")
    expect(events.filter((e) => e.event === "onboarding_step").map((e) => e.properties.step)).toEqual(["greeting_skipped"])
    expect(events.some((e) => e.event === "onboarding_done")).toBe(true)
    expect((await call(u, "/greeting/skip", {})).status).toBe(409)
})

test("the preview knows whether the footer is added: until a purchase", async () => {
    const u = await ready()
    expect(await (await call(u, "/greeting")).json()).toMatchObject({ footer: true })
})

test("the pair step reports the code asked, shown and failed, with the reason", async () => {
    const { user_id } = await makeUser()
    await recordStep(user_id, OnboardingStep.Questionnaire)
    events.length = 0
    for (const body of [{ event: "continued", mode: "code" }, { event: "asked", mode: "code" }, { event: "shown", mode: "code" }, { event: "failed", mode: "qr", error: "timeout" }])
        expect((await call(user_id, "/pair/event", body)).status).toBe(200)
    expect(events.map((e) => [e.properties.step, e.properties.mode, e.properties.error])).toEqual([["pair_continued", "code", undefined], ["pair_asked", "code", undefined], ["pair_shown", "code", undefined], ["pair_failed", "qr", "timeout"]])
    const steps = (await db.selectFrom("onboarding_steps").select("step").where("user_id", "=", user_id).execute()).map((r) => r.step)
    expect(steps).toEqual(expect.arrayContaining([OnboardingStep.PairContinued, OnboardingStep.PairAsked, OnboardingStep.PairShown, OnboardingStep.PairFailed]))
})

test("pair events: only known values, and only on the pair step", async () => {
    const { user_id } = await makeUser()
    await recordStep(user_id, OnboardingStep.Questionnaire)
    expect((await call(user_id, "/pair/event", { event: "failed", mode: "code", error: "<@everyone>" })).status).toBe(400)
    expect((await call(user_id, "/pair/event", { event: "nope", mode: "code" })).status).toBe(400)
    expect((await call(await ready(), "/pair/event", { event: "asked", mode: "code" })).status).toBe(409)
})
