// What Meta (Facebook ads, Conversions API) is told by a request: page views of visits that came from one of our ads, and
// signups. Never from Europe or from a browser that opted out, never anything the account holds, and without a cookie or a
// browser script. The rest of the funnel: job/meta.test.ts.
import { afterEach, beforeEach, expect, setDefaultTimeout, test } from "bun:test"
import { db } from "../db"
import { config } from "../config"
import app from "./app"
import { META_FBCLID_MAX } from "./limits"
import { setMeta } from "./meta"
import { cookieFor, makeUser, trackUser } from "./test-util"
import { setMaxActive, waitlistStatus } from "./waitlist"

setDefaultTimeout(60_000)

const CHROME = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36"
const CLICK = "IwAR2F4-dbP0l7Mn1IawQQGCINEz7_PYXQvwjNwB"

let calls: { url: string; body: any }[] = []
const stub = (async (url: string, init: RequestInit) => {
    calls.push({ url, body: JSON.parse(String(init.body)) })
    return new Response("{}")
}) as unknown as typeof fetch

const realFetch = globalThis.fetch
const secret = process.env.GOOGLE_CLIENT_SECRET
let max = 0
beforeEach(async () => {
    calls = []
    max = (await waitlistStatus()).max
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

const request = async (path: string, headers: Record<string, string> = {}, method = "GET") => {
    const res = await app.request(`http://localhost${path}`, {
        method,
        headers: { "cf-connecting-ip": "203.0.113.7", "cf-ipcountry": "IL", "user-agent": CHROME, ...headers },
    })
    await new Promise((r) => setTimeout(r, 5))
    return res
}

/** /login, then Google's callback with the state we were given, logging in `email`. */
const signUp = async (path: string, headers: Record<string, string> = {}, email = `meta-${crypto.randomUUID()}@example.com`) => {
    const start = await request(path, headers)
    const state = new URL(start.headers.get("location")!).searchParams.get("state")!
    const stateCookie = /g_state=([^;]*)/.exec(start.headers.get("set-cookie")!)![1]!
    const claims = { iss: "https://accounts.google.com", aud: config.google.clientId, exp: Math.floor(Date.now() / 1000) + 600, email, email_verified: true }
    const id_token = `x.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.x`
    globalThis.fetch = (async () => Response.json({ id_token })) as unknown as typeof fetch
    const res = await request(`/login?code=secret-code&state=${encodeURIComponent(state)}`, { ...headers, cookie: `g_state=${stateCookie}` })
    globalThis.fetch = realFetch
    const user = await db.selectFrom("users").select("user_id").where("email", "=", email).executeTakeFirstOrThrow()
    trackUser(user.user_id)
    return { start, res, state, stateCookie, email }
}

test("a landing from an ad is a PageView with the click, the address and the browser, and nothing else", async () => {
    const before = Date.now()
    await request(`/en/pricing?fbclid=${CLICK}&utm_source=facebook&code=secret`, { referer: "https://l.facebook.com/" })
    expect(calls).toHaveLength(1)
    expect(calls[0]!.url).toBe("https://graph.facebook.com/v27.0/123/events")
    const { access_token, data, ...rest } = calls[0]!.body
    expect(access_token).toBe("meta_test")
    expect(rest).toEqual({})
    expect(data).toHaveLength(1)
    const { event_time, event_id, user_data, ...event } = data[0]
    expect(event).toEqual({ event_name: "PageView", action_source: "website", event_source_url: "https://berta.co/en/pricing" })
    expect(Math.abs(event_time - before / 1000)).toBeLessThan(60)
    expect(event_id).toBeString()
    const { fbc, ...visitor } = user_data
    expect(visitor).toEqual({ client_ip_address: "203.0.113.7", client_user_agent: CHROME })
    const [prefix, index, created, ...click] = fbc.split(".")
    expect([prefix, index, click.join(".")]).toEqual(["fb", "1", CLICK])
    expect(Number(created)).toBeGreaterThanOrEqual(before)
})

test("a visit that did not come from an ad is not sent, and its links are left alone", async () => {
    const res = await request("/en", { referer: "https://www.google.com/" })
    expect(await res.text()).not.toContain("fbclid")
    expect(calls).toEqual([])
})

test("no cookie is set for the ad click", async () => {
    const res = await request(`/en?fbclid=${CLICK}`)
    expect(res.headers.getSetCookie().map((c) => c.split("=")[0])).toEqual(["lang"])
})

test("the click stays in the page's own links, so it is still there at sign-in", async () => {
    const res = await request(`/en?fbclid=${CLICK}`)
    const html = await res.text()
    expect(html).toContain(`href="/en/pricing?fbclid=${CLICK}"`)
    expect(html).toContain(`href="/en/dash?fbclid=${CLICK}"`)
    expect(html).not.toMatch(new RegExp(`href="https?://[^"]*${CLICK}`))
    expect(res.headers.get("cache-control")).toStartWith("private")
})

test("links keep their query and fragment", async () => {
    const html = await (await request(`/en/feedback?fbclid=${CLICK}`)).text()
    expect(html).toMatch(new RegExp(`href="/login\\?next=[^"]*&fbclid=${CLICK}"`))
    const guide = await (await request(`/en/guide?fbclid=${CLICK}`)).text()
    expect(guide).toContain('href="#mcp"')
})

test("Europe, an unknown country, Global Privacy Control, bots and prefetches are not sent", async () => {
    const refused: Record<string, string>[] = [
        { "cf-ipcountry": "DE" }, { "cf-ipcountry": "GB" }, { "cf-ipcountry": "CH" }, { "cf-ipcountry": "NO" }, { "cf-ipcountry": "XX" },
        { "cf-ipcountry": "T1" }, { "cf-ipcountry": "" }, { "sec-gpc": "1" }, { "user-agent": "facebookexternalhit/1.1" }, { "sec-purpose": "prefetch" },
    ]
    for (const headers of refused) {
        const res = await request(`/en?fbclid=${CLICK}`, headers)
        expect(res.status).toBe(200)
    }
    expect(calls).toEqual([])
    expect(await (await request(`/en?fbclid=${CLICK}`, { "cf-ipcountry": "DE" })).text()).not.toContain(`fbclid=${CLICK}`)
})

test("a malformed or oversized click id is ignored", async () => {
    for (const bad of ["", "a%22%3E%3Cscript%3E", "a b", "x".repeat(META_FBCLID_MAX + 1)]) {
        const html = await (await request(`/en?fbclid=${bad}`)).text()
        expect(html).not.toContain("pricing?fbclid")
    }
    expect(calls).toEqual([])
})

test("only served public pages are sent", async () => {
    const cookie = `session=x`
    for (const path of ["/en/dash", "/en/blog/nope", "/pricing", "/style.css", "/admin", "/stop/x"]) await request(`${path}?fbclid=${CLICK}`, { cookie })
    await request(`/en?fbclid=${CLICK}`, {}, "HEAD")
    expect(calls).toEqual([])
})

test("a signup after an ad click is a CompleteRegistration, with no email", async () => {
    await setMaxActive(1_000_000)
    const { email, state, stateCookie } = await signUp(`/login?fbclid=${CLICK}`)
    expect(state).toStartWith(`${stateCookie}~fb.1.`)
    expect(stateCookie).not.toContain(CLICK)
    expect(calls.map((c) => c.body.data[0].event_name)).toEqual(["CompleteRegistration"])
    const [event] = calls[0]!.body.data
    expect(event.event_source_url).toBe("https://berta.co/login")
    expect(event.user_data.fbc).toEndWith(`.${CLICK}`)
    for (const part of ["secret-code", email, "user_id", "waitlist", '"em"']) expect(JSON.stringify(calls[0]!.body)).not.toContain(part)

    await signUp(`/login?fbclid=${CLICK}`, {}, email)
    expect(calls).toHaveLength(1)
})

test("a popup sign-in takes the click from our own page that opened it", async () => {
    await signUp("/login?popup=1", { referer: `http://localhost/en/dash?fbclid=${CLICK}` })
    expect(calls.map((c) => c.body.data[0].user_data.fbc.split(".")[3])).toEqual([CLICK])
})

test("another site's referrer is not an ad click", async () => {
    await signUp("/login", { referer: `https://evil.example/?fbclid=${CLICK}` })
    expect(calls.map((c) => c.body.data[0].user_data.fbc)).toEqual([undefined])
})

test("a European sign-in carries nothing to Google and sends nothing", async () => {
    const { state, stateCookie } = await signUp(`/login?fbclid=${CLICK}`, { "cf-ipcountry": "FR" })
    expect(state).toBe(stateCookie)
    expect(calls).toEqual([])
})

test("a state that does not match the cookie is refused, click or not", async () => {
    const res = await request(`/login?code=x&state=other~fb.1.1.${CLICK}`, { cookie: "g_state=mine" })
    expect(res.headers.get("location")).toBe("/en")
    expect(calls).toEqual([])
})

test("without a configured dataset nothing is sent, carried or rewritten", async () => {
    setMeta(null)
    const html = await (await request(`/en?fbclid=${CLICK}`)).text()
    expect(html).not.toContain("pricing?fbclid")
    const start = await request(`/login?fbclid=${CLICK}`)
    expect(new URL(start.headers.get("location")!).searchParams.get("state")).not.toContain(CLICK)
    expect(calls).toEqual([])
})

test("Meta down changes nothing", async () => {
    setMeta((async () => { throw new Error("down") }) as unknown as typeof fetch)
    expect((await request(`/en?fbclid=${CLICK}`)).status).toBe(200)
    const { res } = await signUp(`/login?fbclid=${CLICK}`)
    expect(res.headers.get("set-cookie")).toContain("session=")
})

test("a logged-in visitor's page view carries no account data", async () => {
    const u = await makeUser()
    await request(`/en?fbclid=${CLICK}`, { cookie: cookieFor(u.user_id) })
    expect(Object.keys(calls[0]!.body.data[0].user_data).sort()).toEqual(["client_ip_address", "client_user_agent", "fbc"])
})

test("the privacy policy says what Meta gets", async () => {
    const html = await (await request("/en/privacy")).text()
    expect(html).toContain("Meta (Facebook and Instagram)")
    expect(html).toContain("Global Privacy Control")
})

// Most ad clicks open in Facebook's or Instagram's own browser, where Google refuses to sign anyone in.
const INSTAGRAM = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram 340.0.0"
const FACEBOOK = "Mozilla/5.0 (Linux; Android 14; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/130.0 Mobile Safari/537.36 [FB_IAB/FB4A;FBAV/480.0]"

test("sign-in inside the Facebook or Instagram browser says to open a real one, keeping the click", async () => {
    for (const agent of [INSTAGRAM, FACEBOOK]) {
        const res = await request(`/login?fbclid=${CLICK}`, { "user-agent": agent, "accept-language": "en" })
        expect(res.status).toBe(200)
        expect(res.headers.get("location")).toBeNull()
        const html = await res.text()
        expect(html).toContain("Open berta.co in your browser")
        expect(html).toContain(`<code>http://localhost/en?fbclid=${CLICK}</code>`)
        expect(html).toContain("/copy.js")
    }
})

test("that page is translated, and has a plain address without a click", async () => {
    const html = await (await request("/login?popup=1", { "user-agent": INSTAGRAM, cookie: "lang=he", "cf-ipcountry": "DE" })).text()
    expect(html).toContain('dir="rtl"')
    expect(html).toContain("<code>http://localhost/he</code>")
})

// The admin panel's test events: Events Manager gives a code that changes, typed in /admin and kept by that browser only.
const asAdmin = async (run: (cookie: string) => Promise<void>) => {
    const admin = await makeUser()
    const before = process.env.ADMIN_EMAIL
    process.env.ADMIN_EMAIL = (await db.selectFrom("users").select("email").where("user_id", "=", admin.user_id).executeTakeFirstOrThrow()).email
    try {
        await run(cookieFor(admin.user_id))
    } finally {
        if (before === undefined) delete process.env.ADMIN_EMAIL
        else process.env.ADMIN_EMAIL = before
    }
}
const testForm = (cookie: string, fields: Record<string, string>, headers: Record<string, string> = {}) =>
    app.request("http://localhost/admin/meta-test", {
        method: "POST",
        headers: { cookie, "content-type": "application/x-www-form-urlencoded", "sec-fetch-site": "same-origin", "cf-connecting-ip": "203.0.113.7", "cf-ipcountry": "DE", "user-agent": CHROME, ...headers },
        body: new URLSearchParams(fields),
    })
/** The `meta_test=…` pair the response asks the browser to keep. */
const testCookie = (res: Response) => res.headers.getSetCookie().find((c) => c.startsWith("meta_test="))?.split(";")[0]

test("the admin page offers test events and says whether this visit would be reported", async () => {
    await asAdmin(async (cookie) => {
        const page = async (country: string) => (await request("/admin", { cookie, "cf-ipcountry": country })).text()
        expect(await page("IL")).toContain('action="/admin/meta-test"')
        expect(await page("IL")).toContain("This visit would be reported")
        expect(await page("DE")).toContain("This visit would not be reported")
    })
})

test("sending test events sends every kind with the code, and shows Meta's answer", async () => {
    setMeta((async (url: string, init: RequestInit) => {
        calls.push({ url, body: JSON.parse(String(init.body)) })
        return Response.json({ events_received: 9 })
    }) as unknown as typeof fetch)
    await asAdmin(async (cookie) => {
        // From Europe too: it is the admin's own visit, sent on their request.
        const res = await testForm(cookie, { code: " TEST74627 " })
        expect(res.status).toBe(200)
        expect(await res.text()).toContain("Meta received 9 events")
        expect(calls).toHaveLength(1)
        expect(calls[0]!.body.test_event_code).toBe("TEST74627")
        expect(calls[0]!.body.data.map((e: any) => e.event_name)).toEqual(["PageView", "CompleteRegistration", "DevicePaired", "ContactCreated", "TemplateCreated", "ScheduleCreated", "OnboardingQuestion1", "OnboardingQuestion2", "OnboardingQuestion3", "OnboardingQuestionnaire", "OnboardingGreetingOccasion", "OnboardingGreetingTemplate", "OnboardingGreetingContact", "OnboardingGreetingScheduled", "OnboardingGreetingGroup", "OnboardingGreetingGoogle", "OnboardingGreetingGroups", "OnboardingTest", "OnboardingDone"])
        expect(calls[0]!.body.data[0].user_data).toMatchObject({ client_ip_address: "203.0.113.7", client_user_agent: CHROME, fbc: expect.stringMatching(/^fb\.1\.\d{13}\.admin_test$/) })
        expect(testCookie(res)).toContain("TEST74627")
        expect(res.headers.getSetCookie().join()).toContain("Max-Age=3600")
    })
})

test("Meta's refusal is shown, and so is an unreachable Meta", async () => {
    await asAdmin(async (cookie) => {
        setMeta((async () => Response.json({ error: { message: "Invalid OAuth access token." } }, { status: 400 })) as unknown as typeof fetch)
        expect(await (await testForm(cookie, { code: "TEST1" })).text()).toContain("Invalid OAuth access token.")
        setMeta((async () => { throw new Error("down") }) as unknown as typeof fetch)
        expect(await (await testForm(cookie, { code: "TEST1" })).text()).toContain("Meta did not answer")
    })
})

test("while testing, this browser's real visits and signup are test events; nobody else's are", async () => {
    await setMaxActive(1_000_000)
    let kept = ""
    await asAdmin(async (cookie) => { kept = testCookie(await testForm(cookie, { code: "TEST74627" }))! })
    calls = []
    await request(`/en?fbclid=${CLICK}`, { cookie: kept })
    await request(`/en?fbclid=${CLICK}`)
    await request(`/en?fbclid=${CLICK}`, { cookie: "meta_test=TESTFORGED" })
    expect(calls.map((c) => c.body.test_event_code)).toEqual(["TEST74627", undefined, undefined])

    calls = []
    const start = await request(`/login?fbclid=${CLICK}`)
    const state = new URL(start.headers.get("location")!).searchParams.get("state")!
    const claims = { iss: "https://accounts.google.com", aud: config.google.clientId, exp: Math.floor(Date.now() / 1000) + 600, email: `meta-${crypto.randomUUID()}@example.com`, email_verified: true }
    globalThis.fetch = (async () => Response.json({ id_token: `x.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.x` })) as unknown as typeof fetch
    await request(`/login?code=c&state=${encodeURIComponent(state)}`, { cookie: `g_state=${state.split("~")[0]}; ${kept}` })
    globalThis.fetch = realFetch
    trackUser((await db.selectFrom("users").select("user_id").where("email", "=", claims.email).executeTakeFirstOrThrow()).user_id)
    expect(calls.map((c) => [c.body.data[0].event_name, c.body.test_event_code])).toEqual([["CompleteRegistration", "TEST74627"]])
})

test("stop testing forgets the code; a bad code and anyone but the admin send nothing", async () => {
    await asAdmin(async (cookie) => {
        const stopped = await testForm(cookie, { stop: "1", code: "TEST74627" })
        expect(stopped.status).toBe(303)
        expect(stopped.headers.getSetCookie().join()).toMatch(/meta_test=;.*Max-Age=0/)
        for (const code of ["", "a b", "x".repeat(41)]) expect((await testForm(cookie, { code })).headers.get("location")).toBe("/admin?error=1")
        expect((await testForm(cookieFor((await makeUser()).user_id), { code: "TEST1" })).status).toBe(404)
        expect((await testForm(cookie, { code: "TEST1" }, { "sec-fetch-site": "cross-site", origin: "https://evil.example" })).status).toBe(403)
    })
    expect(calls).toEqual([])
})
