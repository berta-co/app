import { expect, setDefaultTimeout, test } from "bun:test"
import { sign } from "cookie-signature"
import { db } from "../db"
import app from "./app"
import { TERMS_COOKIE, TERMS_VERSION } from "./terms"
import { cookieFor, makeUser } from "./test-util"

setDefaultTimeout(60_000)

const newUser = () => makeUser({ acceptTerms: false })
const get = (path: string, cookie: string) => app.request(path, { headers: { cookie } })
const decide = (decision: string, cookie?: string, headers: Record<string, string> = {}) =>
    app.request("/dash/terms", {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded", ...(cookie ? { cookie } : {}), ...headers },
        body: new URLSearchParams({ decision }),
    })
const acceptances = (user_id: number) => db.selectFrom("terms_acceptances").select("version").where("user_id", "=", user_id).execute()
const termsCookie = (value: object) => `${TERMS_COOKIE}=${encodeURIComponent(sign(JSON.stringify(value), process.env.COOKIE_SECRET!))}`
const setCookies = (res: Response) => res.headers.getSetCookie().join("\n")

test("a user who has not accepted gets the terms dialog instead of the dashboard", async () => {
    const u = await newUser()
    const res = await get("/en/dash", cookieFor(u.user_id))
    expect(res.status).toBe(200)
    const html = await res.text()
    expect(html).toContain("<dialog open")
    expect(html).toContain('href="/en/terms"')
    expect(html).toContain("By using this dashboard you agree to the")
    expect(html).toContain("not an official WhatsApp product")
    expect(html).toContain('action="/dash/terms"')
    expect(html).toContain('value="accept"')
    expect(html).toContain('value="reject"')
    expect(html).not.toContain('id="boot"') // no user data before acceptance
    expect(html).not.toContain("/build/main.js")
    expect(setCookies(res)).not.toContain(TERMS_COOKIE)
})

test("the dialog is translated", async () => {
    const u = await newUser()
    const html = await (await get("/he/dash", cookieFor(u.user_id))).text()
    expect(html).toContain('dir="rtl"')
    expect(html).toContain('href="/he/terms"')
    expect(html).toContain("אינו מוצר רשמי של WhatsApp")
})

test("the dashboard's data and writes need acceptance", async () => {
    const u = await newUser()
    const cookie = cookieFor(u.user_id)
    for (const path of ["/api/contacts", "/dash/limits"]) {
        const res = await get(path, cookie)
        expect(res.status).toBe(403)
        expect(await res.json()).toEqual({ error: "terms_required" })
    }
    const write = await app.request("/api/contact", { method: "POST", headers: { cookie, "content-type": "application/json" }, body: JSON.stringify({ first_name: "A", phone: "+15550001111" }) })
    expect(write.status).toBe(403)
    expect(await db.selectFrom("contacts").select("contact_id").where("user_id", "=", u.user_id).execute()).toEqual([])
})

test("accepting records it, sets the signed cookie and opens the dashboard", async () => {
    const u = await newUser()
    const cookie = cookieFor(u.user_id)
    const res = await decide("accept", `${cookie}; lang=he`)
    expect(res.status).toBe(303)
    expect(res.headers.get("location")).toBe("/he/dash")
    expect(setCookies(res)).toMatch(new RegExp(`${TERMS_COOKIE}=[^;]+;.*HttpOnly`))
    expect(await acceptances(u.user_id)).toEqual([{ version: TERMS_VERSION }])
    expect(await (await get("/en/dash", cookie)).text()).toContain('id="boot"')
    expect((await get("/api/contacts", cookie)).status).toBe(200)
    // Accepting again (a second tab) changes nothing.
    expect((await decide("accept", cookie)).status).toBe(303)
    expect(await acceptances(u.user_id)).toHaveLength(1)
})

test("rejecting logs out and records nothing", async () => {
    const u = await newUser()
    const res = await decide("reject", cookieFor(u.user_id))
    expect(res.status).toBe(303)
    expect(res.headers.get("location")).toBe("/en")
    expect(setCookies(res)).toContain("session=;")
    expect(await acceptances(u.user_id)).toEqual([])
})

test("anything but an explicit accept is not an acceptance", async () => {
    const u = await newUser()
    await decide("", cookieFor(u.user_id))
    expect(await acceptances(u.user_id)).toEqual([])
})

test("deciding needs a session and a same-origin request", async () => {
    const u = await newUser()
    const anon = await decide("accept")
    expect(anon.headers.get("location")).toBe("/login")
    expect((await decide("accept", cookieFor(u.user_id), { origin: "https://evil.example" })).status).toBe(403)
    expect(await acceptances(u.user_id)).toEqual([])
})

test("a valid terms cookie is trusted without reading the database", async () => {
    const u = await newUser()
    const cookie = `${cookieFor(u.user_id)}; ${termsCookie({ user_id: u.user_id, terms: TERMS_VERSION })}`
    expect((await get("/api/contacts", cookie)).status).toBe(200)
})

test("a terms cookie of another user, an older version or without a valid signature is ignored", async () => {
    const u = await newUser()
    const other = await newUser()
    for (const bad of [
        termsCookie({ user_id: other.user_id, terms: TERMS_VERSION }),
        termsCookie({ user_id: u.user_id, terms: "2000-01-01" }),
        `${TERMS_COOKIE}=${encodeURIComponent(JSON.stringify({ user_id: u.user_id, terms: TERMS_VERSION }))}`,
    ]) {
        expect((await get("/api/contacts", `${cookieFor(u.user_id)}; ${bad}`)).status).toBe(403)
    }
})

test("an older acceptance does not cover the current version", async () => {
    const u = await newUser()
    await db.insertInto("terms_acceptances").values({ user_id: u.user_id, version: "2000-01-01" }).execute()
    expect((await get("/api/contacts", cookieFor(u.user_id))).status).toBe(403)
})

test("an accepted user without the cookie (another browser) gets it from the database", async () => {
    const u = await makeUser()
    const res = await get("/en/dash", cookieFor(u.user_id))
    expect(await res.text()).toContain('id="boot"')
    expect(setCookies(res)).toContain(`${TERMS_COOKIE}=`)
})

test("the terms page says this is not an official WhatsApp product or API", async () => {
    const html = await (await app.request("/en/terms")).text()
    expect(html).toContain("not an official WhatsApp product")
})

test("accepting keeps a pairing link, so its dialog still opens; anything else in it is dropped", async () => {
    const u = await newUser()
    const html = await (await get("/en/dash?pair=12", cookieFor(u.user_id))).text()
    expect(html).toContain('name="pair" value="12"')
    const send = (pair: string) =>
        app.request("/dash/terms", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", cookie: cookieFor(u.user_id) }, body: new URLSearchParams({ decision: "accept", pair }) })
    expect((await send("12")).headers.get("location")).toBe("/en/dash?pair=12#setup")
    for (const junk of ["x", "1&a=b", "//evil.example", ""]) expect((await send(junk)).headers.get("location")).toBe("/en/dash")
    expect(await (await get("/en/dash?pair=%22%3E", cookieFor((await newUser()).user_id))).text()).not.toContain('name="pair"')
})
