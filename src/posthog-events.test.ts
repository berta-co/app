// Which requests become analytics events: page views of the public pages, sign-in clicks and signups.
import { afterAll, afterEach, beforeEach, expect, setDefaultTimeout, test } from "bun:test"
import { db } from "../db"
import { config } from "../config"
import app from "./app"
import { removePosts, seedPost } from "./blog/test-posts"
import { setPostHog } from "./posthog"
import { setWorkerUrl } from "./worker-client"
import { cookieFor, makeUser, trackUser } from "./test-util"
import { setMaxActive, waitlistStatus } from "./waitlist"

setDefaultTimeout(60_000)

const CHROME = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36"

let calls: any[] = []
const stub = (async (_url: string, init: RequestInit) => {
    calls.push(JSON.parse(String(init.body)))
    return new Response("{}")
}) as unknown as typeof fetch

const realFetch = globalThis.fetch
const secret = process.env.GOOGLE_CLIENT_SECRET
let max = 0
beforeEach(async () => {
    calls = []
    max = (await waitlistStatus()).max
    process.env.GOOGLE_CLIENT_SECRET = "test-secret"
    setPostHog(stub)
})
afterEach(async () => {
    setPostHog(null)
    globalThis.fetch = realFetch
    if (secret === undefined) delete process.env.GOOGLE_CLIENT_SECRET
    else process.env.GOOGLE_CLIENT_SECRET = secret
    await setMaxActive(max)
})

const request = async (path: string, init: { method?: string; cookie?: string } = {}) => {
    const res = await app.request(path, {
        method: init.method ?? "GET",
        headers: { "cf-connecting-ip": "203.0.113.7", "user-agent": CHROME, ...(init.cookie && { cookie: init.cookie }) },
    })
    await new Promise((r) => setTimeout(r, 5))
    return res
}

/** A Google login of `email`, as the callback sees it. */
const googleLogin = async (email: string) => {
    const claims = { iss: "https://accounts.google.com", aud: config.google.clientId, exp: Math.floor(Date.now() / 1000) + 600, email, email_verified: true }
    const id_token = `x.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.x`
    globalThis.fetch = (async () => Response.json({ id_token })) as unknown as typeof fetch
    const res = await request("/login?code=secret-code&state=s", { cookie: "g_state=s" })
    globalThis.fetch = realFetch
    const user = await db.selectFrom("users").select("user_id").where("email", "=", email).executeTakeFirstOrThrow()
    trackUser(user.user_id)
    return { res, user_id: user.user_id }
}
const newEmail = () => `posthog-${crypto.randomUUID()}@example.com`

afterAll(removePosts)

test("a public page is a pageview", async () => {
    const paths = ["/en", "/he/pricing", "/en/feedback?type=bug", "/en/blog", `/en/blog/${await seedPost()}`]
    for (const path of paths) expect((await request(path)).status).toBe(200)
    expect(calls.map((c) => c.event)).toEqual(paths.map(() => "$pageview"))
    expect(calls.map((c) => c.properties.$pathname)).toEqual(paths.map((p) => p.split("?")[0]!))
    expect(JSON.stringify(calls[2])).not.toContain("type=bug")
})

test("nothing else is a pageview", async () => {
    const u = await makeUser()
    for (const path of ["/en/dash", "/en/waitlist", "/en/blog/nope", "/pricing", "/style.css", "/admin", "/stop/x"]) await request(path)
    await request("/en/dash", { cookie: cookieFor(u.user_id) })
    await request("/en", { method: "HEAD" })
    await request("/en/feedback", { method: "POST" })
    expect(calls).toEqual([])
})

test("a logged-out visit to /login is a sign-in click", async () => {
    for (const path of ["/login", "/login?popup=1"]) {
        const res = await request(path)
        expect(res.status).toBe(302)
        expect(res.headers.get("location")).toStartWith("https://accounts.google.com/")
    }
    expect(calls.map((c) => [c.event, c.properties.$pathname])).toEqual([["signin_click", "/login"], ["signin_click", "/login"]])
})

test("a logged-in visit, the contacts import and a refused login are no sign-in click", async () => {
    const cookie = cookieFor((await makeUser()).user_id)
    await request("/login", { cookie })
    await request("/login?contacts=1", { cookie })
    await request("/login?error=access_denied&state=s")
    expect(calls).toEqual([])
})

test("a signup is sent once, with nothing about the account", async () => {
    await setMaxActive(1_000_000)
    const email = newEmail()
    const { user_id } = await googleLogin(email)
    expect(calls.map((c) => c.event)).toEqual(["signup"])
    expect(calls[0].properties).toMatchObject({ $pathname: "/login", waitlisted: false })
    const sent = JSON.stringify(calls[0])
    for (const secretPart of ["secret-code", email, "user_id"]) expect(sent).not.toContain(secretPart)
    expect(Object.values(calls[0].properties)).not.toContain(user_id)

    await googleLogin(email)
    expect(calls).toHaveLength(1)
})

test("a signup over the limit is waitlisted", async () => {
    await setMaxActive(0)
    await googleLogin(newEmail())
    expect(calls.map((c) => [c.event, c.properties.waitlisted])).toEqual([["signup", true]])
})

test("PostHog down changes nothing", async () => {
    setPostHog((async () => { throw new Error("down") }) as unknown as typeof fetch)
    expect((await request("/en")).status).toBe(200)
    const { res } = await googleLogin(newEmail())
    expect(res.status).toBe(302)
    expect(res.headers.get("set-cookie")).toContain("session=")
})

test("the privacy policy names PostHog", async () => {
    const html = await (await request("/en/privacy")).text()
    expect(html).toContain("PostHog (in the EU)")
    expect(html).toContain("the page language, the type of device, whether you are signed in")
    expect(html).toContain("how far a new account gets in the first-use setup (which step, and the language)")
})

const post = (user_id: number, path: string) =>
    app.request(`/dash/onboarding${path}`, { method: "POST", headers: { "content-type": "application/json", origin: "http://localhost", cookie: cookieFor(user_id), "user-agent": CHROME, "cf-connecting-ip": "203.0.113.7", "accept-language": "es" }, body: "{}" })
const onboardingCalls = () => calls.filter((c) => String(c.event).startsWith("onboarding"))

test("each onboarding step is sent once, with its step and language and nothing about the account", async () => {
    const u = await makeUser()
    const email = (await db.selectFrom("users").select("email").where("user_id", "=", u.user_id).executeTakeFirstOrThrow()).email
    await db.insertInto("devices").values({ user_id: u.user_id, name: "P", phone_number: "972501234567", paired: true }).execute()
    const get = () => app.request("/dash/onboarding", { headers: { cookie: cookieFor(u.user_id), "user-agent": CHROME, "cf-connecting-ip": "203.0.113.7", "accept-language": "es" } })
    await get()
    await get()
    await post(u.user_id, "/questionnaire/skip")
    await post(u.user_id, "/questionnaire/skip")
    await new Promise((r) => setTimeout(r, 10))
    expect(onboardingCalls().map((c) => [c.event, c.properties.step, c.properties.lang])).toEqual([["onboarding_step", "pair", "es"], ["onboarding_step", "questionnaire_skipped", "es"]])
    await db.insertInto("onboarding_steps").values({ user_id: u.user_id, step: 3 }).execute()
    await post(u.user_id, "/questionnaire/skip")
    await get()
    await new Promise((r) => setTimeout(r, 10))
    expect(onboardingCalls().map((c) => c.event)).toEqual(["onboarding_step", "onboarding_step", "onboarding_done"])
    const sent = JSON.stringify(calls)
    expect(sent).not.toContain(email)
    expect(sent).not.toContain("user_id")
})

test("an answered questionnaire, a test and a skipped test are each sent with their step; the dashboard render does not repeat them", async () => {
    const survey = await db.insertInto("surveys").values({ title: "t", lang: "en", credits: 0, open: true, questions: [{ id: "q", type: "single", text: "Q", required: true, options: [{ id: "a", text: "A" }, { id: "b", text: "B" }] }] }).returning("survey_id").executeTakeFirstOrThrow()
    const saved = config.onboardingSurveys.en
    config.onboardingSurveys.en = survey.survey_id
    let status = 200
    const server = Bun.serve({ port: 0, fetch: () => (status === 200 ? Response.json({ ok: true }) : Response.json({ error: "whatsapp_down" }, { status })) })
    setWorkerUrl(`http://localhost:${server.port}`)
    try {
        const u = await makeUser()
        const headers = { cookie: cookieFor(u.user_id), "user-agent": CHROME, "cf-connecting-ip": "203.0.113.7", "accept-language": "en", origin: "http://localhost", "content-type": "application/json" }
        await db.insertInto("devices").values({ user_id: u.user_id, name: "P", phone_number: "972501234567", paired: true }).execute()
        await app.request("/dash/onboarding", { headers })
        await app.request("/en/dash", { headers })
        expect((await app.request("/dash/onboarding/questionnaire", { method: "POST", headers, body: JSON.stringify({ q_q: "a" }) })).status).toBe(200)
        expect((await app.request("/dash/onboarding/test", { method: "POST", headers, body: "{}" })).status).toBe(200)
        await app.request("/en/dash", { headers })
        await new Promise((r) => setTimeout(r, 10))
        expect(onboardingCalls().map((c) => c.properties.step ?? c.event)).toEqual(["pair", "questionnaire", "test", "onboarding_done"])

        const v = await makeUser()
        const vh = { ...headers, cookie: cookieFor(v.user_id) }
        calls = []
        await db.insertInto("devices").values({ user_id: v.user_id, name: "P", phone_number: "972501234568", paired: true }).execute()
        await db.insertInto("onboarding_steps").values({ user_id: v.user_id, step: 2 }).execute()
        status = 500
        await app.request("/dash/onboarding/test", { method: "POST", headers: vh, body: "{}" })
        expect((await app.request("/dash/onboarding/test/skip", { method: "POST", headers: vh, body: "{}" })).status).toBe(200)
        await new Promise((r) => setTimeout(r, 10))
        expect(onboardingCalls().map((c) => c.properties.step ?? c.event)).toEqual(["pair", "test_skipped", "onboarding_done"])
    } finally {
        setWorkerUrl()
        void server.stop(true)
        config.onboardingSurveys.en = saved
        await db.deleteFrom("surveys").where("survey_id", "=", survey.survey_id).execute()
    }
})
