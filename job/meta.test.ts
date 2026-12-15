// The funnel reported to Meta (docs/facebook-ads.md): an account created outside Europe, without Global Privacy Control,
// gets an identifier kept with it, and the first pairing, contact, own template and schedule are each reported once.
import { afterEach, beforeEach, expect, setDefaultTimeout, test } from "bun:test"
import { db } from "../db"
import { config } from "../config"
import app from "../src/app"
import { META_FUNNEL_MAX_AGE_MS, META_FUNNEL_RETRY_MS, META_FUNNEL_TRIES } from "../src/limits"
import { setMeta } from "../src/meta"
import { OnboardingStep } from "../src/onboarding"
import { seedSchedule } from "../src/test-seed"
import { cookieFor, makeUser, trackUser } from "../src/test-util"
import { setMaxActive, waitlistStatus } from "../src/waitlist"
import { sendMetaFunnel } from "./meta"

setDefaultTimeout(60_000)

const CHROME = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36"
const CLICK = "IwAR2F4-dbP0l7Mn1IawQQGCINEz7_PYXQvwjNwB"
const sha = (v: string) => new Bun.CryptoHasher("sha256").update(v).digest("hex")

let events: any[] = []
const stub = (async (_url: string, init: RequestInit) => {
    events.push(...JSON.parse(String(init.body)).data)
    return new Response("{}")
}) as unknown as typeof fetch
/** What Meta was told about one account (the test database is shared with the other test files). */
const about = (user_id: number) => events.filter((e) => e.user_data.external_id === sha(String(user_id)))
const names = (user_id: number) => about(user_id).map((e) => e.event_name).sort()

const realFetch = globalThis.fetch
const secret = process.env.GOOGLE_CLIENT_SECRET
let max = 0
beforeEach(async () => {
    events = []
    max = (await waitlistStatus()).max
    await setMaxActive(1_000_000)
    process.env.GOOGLE_CLIENT_SECRET = "test-secret"
    setMeta(stub)
})
afterEach(async () => {
    setMeta(null)
    globalThis.fetch = realFetch
    if (secret === undefined) delete process.env.GOOGLE_CLIENT_SECRET
    else process.env.GOOGLE_CLIENT_SECRET = secret
    await setMaxActive(max)
})

const request = async (path: string, headers: Record<string, string> = {}) => {
    const res = await app.request(`http://localhost${path}`, { headers: { "cf-connecting-ip": "203.0.113.7", "cf-ipcountry": "IL", "user-agent": CHROME, ...headers } })
    await new Promise((r) => setTimeout(r, 5))
    return res
}

const signUp = async (path = "/login", headers: Record<string, string> = {}, email = `funnel-${crypto.randomUUID()}@example.com`) => {
    const start = await request(path, headers)
    const state = new URL(start.headers.get("location")!).searchParams.get("state")!
    const stateCookie = /g_state=([^;]*)/.exec(start.headers.get("set-cookie")!)![1]!
    const claims = { iss: "https://accounts.google.com", aud: config.google.clientId, exp: Math.floor(Date.now() / 1000) + 600, email, email_verified: true }
    globalThis.fetch = (async () => Response.json({ id_token: `x.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.x` })) as unknown as typeof fetch
    await request(`/login?code=c&state=${encodeURIComponent(state)}`, { ...headers, cookie: `g_state=${stateCookie}` })
    globalThis.fetch = realFetch
    const { user_id } = await db.selectFrom("users").select("user_id").where("email", "=", email).executeTakeFirstOrThrow()
    trackUser(user_id)
    return { user_id, email }
}

const enrolled = async (user_id: number) => (await db.selectFrom("meta_users").selectAll().where("user_id", "=", user_id).executeTakeFirst()) ?? null

/** Every step of the funnel, done by this user. */
const doEverything = async (user_id: number) => {
    const { device_id } = await seedSchedule({ user_id })
    await db.updateTable("devices").set({ paired_at: new Date() }).where("device_id", "=", device_id).execute()
}
const addContact = (user_id: number) => db.insertInto("contacts").values({ user_id, first_name: "Ann", phone: `9${Math.floor(Math.random() * 1e9)}` }).execute()

test("a signup without an ad click is reported with a hash of the email, and the account is kept for later events", async () => {
    const { user_id, email } = await signUp()
    expect(about(user_id).map((e) => e.event_name)).toEqual(["CompleteRegistration"])
    expect(about(user_id)[0].user_data).toEqual({ client_ip_address: "203.0.113.7", client_user_agent: CHROME, external_id: sha(String(user_id)), em: sha(email) })
    expect(JSON.stringify(events)).not.toContain(email)
    expect(await enrolled(user_id)).toMatchObject({ fbc: null, user_agent: CHROME })
})

test("with an ad click the click identifies the account, and the email is not sent", async () => {
    const { user_id } = await signUp(`/login?fbclid=${CLICK}`)
    const { user_data } = about(user_id)[0]
    expect(Object.keys(user_data).sort()).toEqual(["client_ip_address", "client_user_agent", "external_id", "fbc"])
    expect((await enrolled(user_id))!.fbc).toBe(user_data.fbc)
})

test("Europe, an unknown country and Global Privacy Control are neither reported nor kept", async () => {
    for (const headers of [{ "cf-ipcountry": "DE" }, { "cf-ipcountry": "XX" }, { "sec-gpc": "1" }] as Record<string, string>[]) {
        const { user_id } = await signUp(`/login?fbclid=${CLICK}`, headers)
        await doEverything(user_id)
        await sendMetaFunnel()
        expect(about(user_id)).toEqual([])
        expect(await enrolled(user_id)).toBeNull()
    }
})

test("without a configured dataset nothing is kept", async () => {
    setMeta(null)
    const { user_id } = await signUp()
    expect(await enrolled(user_id)).toBeNull()
})

test("an account that existed already is never reported", async () => {
    const u = await makeUser()
    const { email } = await db.selectFrom("users").select("email").where("user_id", "=", u.user_id).executeTakeFirstOrThrow()
    await signUp("/login", {}, email)
    await doEverything(u.user_id)
    await sendMetaFunnel()
    expect(about(u.user_id)).toEqual([])
    expect(await enrolled(u.user_id)).toBeNull()
})

test("a new account's welcome template is not a step of the funnel", async () => {
    const { user_id } = await signUp()
    expect(await db.selectFrom("templates").select("created_at").where("user_id", "=", user_id).execute()).toEqual([{ created_at: null }])
    events = []
    await sendMetaFunnel()
    expect(about(user_id)).toEqual([])
})

test("the first pairing, contact, template and schedule are each reported once, when they happened", async () => {
    const { user_id, email } = await signUp()
    events = []
    const before = Math.floor(Date.now() / 1000) - 1
    await doEverything(user_id)
    await sendMetaFunnel()
    expect(names(user_id)).toEqual(["ContactCreated", "DevicePaired", "ScheduleCreated", "TemplateCreated"])
    for (const e of about(user_id)) {
        const { event_name, event_id, event_time, user_data, ...rest } = e
        expect(rest).toEqual({ action_source: "website", event_source_url: "https://berta.co/dash" })
        expect(user_data).toEqual({ client_user_agent: CHROME, external_id: sha(String(user_id)), em: sha(email) })
        expect(event_id).toBe(sha(`${user_id}:${event_name}`))
        expect(event_time).toBeGreaterThanOrEqual(before)
    }
    await doEverything(user_id)
    await sendMetaFunnel()
    expect(about(user_id)).toHaveLength(4)
})

test("a group schedule is a schedule", async () => {
    const { user_id } = await signUp()
    const { device_id } = await db.insertInto("devices").values({ user_id, name: "g" }).returning("device_id").executeTakeFirstOrThrow()
    const { group_id } = await db.insertInto("groups").values({ user_id, device_id, wa_id: "1-2@g.us", name: "Family" }).returning("group_id").executeTakeFirstOrThrow()
    const { template_id } = await db.selectFrom("templates").select("template_id").where("user_id", "=", user_id).executeTakeFirstOrThrow()
    await db.insertInto("group_schedules").values({ user_id, group_id, template_id, dtstart: "2030-01-01 09:00:00", rrule: "FREQ=DAILY" }).execute()
    events = []
    await sendMetaFunnel()
    expect(names(user_id)).toEqual(["ScheduleCreated"])
})

test("two runs at once report an event once", async () => {
    const { user_id } = await signUp()
    await addContact(user_id)
    events = []
    await Promise.all([sendMetaFunnel(), sendMetaFunnel()])
    expect(names(user_id)).toEqual(["ContactCreated"])
})

test("what Meta refused is tried again later, a few times", async () => {
    const { user_id } = await signUp()
    await addContact(user_id)
    let tries = 0
    setMeta((async (_url: string, init: RequestInit) => {
        if (String(init.body).includes(sha(String(user_id)))) tries++
        return new Response("no", { status: 500 })
    }) as unknown as typeof fetch)
    const start = Date.now()
    await sendMetaFunnel(new Date(start))
    await sendMetaFunnel(new Date(start + 1000))
    expect(tries).toBe(1)
    for (let i = 1; i <= META_FUNNEL_TRIES + 2; i++) await sendMetaFunnel(new Date(start + i * META_FUNNEL_RETRY_MS))
    expect(tries).toBe(META_FUNNEL_TRIES)
    setMeta(stub)
    events = []
    await sendMetaFunnel(new Date(start + 100 * META_FUNNEL_RETRY_MS))
    expect(about(user_id)).toEqual([])
})

test("a step too old for Meta to accept is not sent", async () => {
    const { user_id } = await signUp()
    await addContact(user_id)
    events = []
    await sendMetaFunnel(new Date(Date.now() + META_FUNNEL_MAX_AGE_MS + 60_000))
    expect(about(user_id)).toEqual([])
})

test("opening the dashboard from Europe or with Global Privacy Control stops the reports for good", async () => {
    for (const headers of [{ "cf-ipcountry": "FR" }, { "sec-gpc": "1" }] as Record<string, string>[]) {
        const { user_id } = await signUp()
        await request("/en/dash", { cookie: cookieFor(user_id), "cf-ipcountry": "XX" })
        expect(await enrolled(user_id)).not.toBeNull()
        await request("/en/dash", { cookie: cookieFor(user_id), ...headers })
        expect(await enrolled(user_id)).toBeNull()
        await request("/en/dash", { cookie: cookieFor(user_id) })
        events = []
        await doEverything(user_id)
        await sendMetaFunnel()
        expect(about(user_id)).toEqual([])
    }
})

test("the privacy policy says that new accounts' first steps go to Meta", async () => {
    const html = await (await request("/en/privacy")).text()
    for (const part of ["a hash of your email address", "first paired a device", "each setup question", "sent or skipped the setup test message", "stop these reports"]) expect(html).toContain(part)
})

/** Writes onboarding steps for an enrolled account. */
const steps = (user_id: number, ...list: number[]) => db.insertInto("onboarding_steps").values(list.map((step) => ({ user_id, step }))).execute()

test("each question, the test (sent or skipped) and the end are reported once", async () => {
    const { user_id } = await signUp()
    events = []
    await steps(user_id, OnboardingStep.FirstQuestion)
    await sendMetaFunnel()
    expect(names(user_id)).toEqual(["OnboardingQuestion1"])
    await steps(user_id, OnboardingStep.SecondQuestion, OnboardingStep.ThirdQuestion)
    await sendMetaFunnel()
    expect(names(user_id)).toEqual(["OnboardingQuestion1", "OnboardingQuestion2", "OnboardingQuestion3"])
    await steps(user_id, OnboardingStep.Questionnaire)
    await sendMetaFunnel()
    expect(names(user_id)).toEqual(["OnboardingQuestion1", "OnboardingQuestion2", "OnboardingQuestion3", "OnboardingQuestionnaire"])
    await sendMetaFunnel()
    expect(names(user_id)).toHaveLength(4)

    const skipper = await signUp()
    events = []
    await steps(skipper.user_id, OnboardingStep.QuestionnaireSkipped, OnboardingStep.TestSkipped)
    await sendMetaFunnel()
    expect(names(skipper.user_id)).toEqual(["OnboardingQuestion1", "OnboardingQuestion2", "OnboardingQuestion3", "OnboardingQuestionnaire", "OnboardingTest"])
    events = []

    await steps(skipper.user_id, OnboardingStep.Done)
    await steps(user_id, OnboardingStep.TestSent, OnboardingStep.Done)
    await sendMetaFunnel()
    expect(names(skipper.user_id)).toEqual(["OnboardingDone"])
    expect(names(user_id)).toEqual(["OnboardingDone", "OnboardingTest"])
    await sendMetaFunnel()
    expect(names(skipper.user_id)).toHaveLength(1)
    expect(names(user_id)).toHaveLength(2)
})

test("onboarding steps of an account with Global Privacy Control are not reported", async () => {
    const { user_id } = await signUp("/login", { "sec-gpc": "1" })
    expect(await enrolled(user_id)).toBeNull()
    await steps(user_id, OnboardingStep.Questionnaire, OnboardingStep.Done)
    await sendMetaFunnel()
    expect(about(user_id)).toEqual([])
})

test("onboarding steps of an account that is not kept (Europe, Global Privacy Control) are not reported", async () => {
    const { user_id } = await signUp("/login", { "cf-ipcountry": "DE" })
    expect(await enrolled(user_id)).toBeNull()
    await steps(user_id, OnboardingStep.Questionnaire, OnboardingStep.TestSent, OnboardingStep.Done)
    await sendMetaFunnel()
    expect(about(user_id)).toEqual([])
})
