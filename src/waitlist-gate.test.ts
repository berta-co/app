import { expect, setDefaultTimeout, test } from "bun:test"
import { db } from "../db"
import app from "./app"
import { bearerFor, cookieFor, makeUser } from "./test-util"
import { pairingDevice } from "./waitlist"

setDefaultTimeout(60_000)

const waitlisted = () => makeUser({ active: false, acceptTerms: false })
const get = (path: string, cookie?: string) => app.request(path, { headers: cookie ? { cookie } : {} })
const post = (path: string, cookie: string, body: unknown) => app.request(path, { method: "POST", headers: { cookie, "content-type": "application/json" }, body: JSON.stringify(body) })
const activateByHand = (user_id: number, at: Date | null = new Date()) => db.updateTable("users").set({ activated_at: at }).where("user_id", "=", user_id).execute()

test("the dashboard redirects a waitlisted user to the waitlist page in their language", async () => {
    const cookie = cookieFor((await waitlisted()).user_id)
    for (const lang of ["en", "he", "es", "pt"]) {
        const res = await get(`/${lang}/dash`, cookie)
        expect(res.status).toBe(302)
        expect(res.headers.get("location")).toBe(`/${lang}/waitlist`)
    }
    const res = await app.request("/waitlist", { headers: { cookie, "accept-language": "he" } })
    expect(res.headers.get("location")).toBe("/he/waitlist")
})

test("the waitlist page explains the flow and offers logout, in every language", async () => {
    const cookie = cookieFor((await waitlisted()).user_id)
    const res = await get("/en/waitlist", cookie)
    expect(res.status).toBe(200)
    expect(res.headers.get("cache-control") ?? "").not.toContain("public")
    const html = await res.text()
    expect(html).toContain("on the waitlist")
    expect(html).toContain("activates your account")
    expect(html).toContain('action="/logout"')
    expect(html).not.toContain('id="boot"')
    expect(html).not.toContain("/build/main.js")
    const he = await (await get("/he/waitlist", cookie)).text()
    expect(he).toContain('dir="rtl"')
    expect(he).toContain("אתם ברשימת ההמתנה")
})

test("the waitlist page sends everyone else to the dashboard", async () => {
    for (const cookie of [undefined, cookieFor((await makeUser()).user_id)]) {
        const res = await get("/en/waitlist", cookie)
        expect(res.status).toBe(302)
        expect(res.headers.get("location")).toBe("/en/dash")
    }
})

test("the web API and dashboard writes refuse a waitlisted user and write nothing", async () => {
    const u = await waitlisted()
    const cookie = cookieFor(u.user_id)
    const refused = [
        await get("/api/contacts", cookie),
        await post("/api/contact", cookie, { first_name: "A", last_name: "B", phone_number: "15551234567" }),
        await get("/dash/limits", cookie),
        await post("/dash/devices", cookie, { name: "phone" }),
        await app.request("/dash/terms", { method: "POST", headers: { cookie, "content-type": "application/x-www-form-urlencoded" }, body: "decision=accept" }),
    ]
    for (const res of refused) {
        expect(res.status).toBe(403)
        expect(await res.json()).toEqual({ error: "waitlist" })
    }
    for (const table of ["contacts", "devices", "terms_acceptances"] as const) {
        expect(await db.selectFrom(table).select("user_id").where("user_id", "=", u.user_id).execute()).toEqual([])
    }
})

test("MCP answers 403 with a readable message, without restarting OAuth", async () => {
    const u = await waitlisted()
    const res = await app.request("/mcp", {
        method: "POST",
        headers: { authorization: `Bearer ${await bearerFor(u.user_id)}`, "content-type": "application/json", accept: "application/json, text/event-stream" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    })
    expect(res.status).toBe(403)
    expect(res.headers.get("www-authenticate")).toBeNull()
    const body = (await res.json()) as { error: string; message: string }
    expect(body.error).toBe("waitlist")
    expect(body.message).toContain("waitlist")
})

test("pairing is allowed only for an active owner of the device", async () => {
    const [waiting, active] = [await waitlisted(), await makeUser()]
    const device = (user_id: number) => db.insertInto("devices").values({ user_id, name: "d" }).returning("device_id").executeTakeFirstOrThrow()
    const [a, b] = [await device(waiting.user_id), await device(active.user_id)]
    expect(await pairingDevice(waiting.user_id, a.device_id)).toBe("waitlist")
    expect(await pairingDevice(active.user_id, b.device_id)).toEqual({ paired: false })
    expect(await pairingDevice(active.user_id, a.device_id)).toBeNull()
})

test("activation opens the dashboard, and the state is never cached", async () => {
    const u = await waitlisted()
    const cookie = cookieFor(u.user_id)
    await activateByHand(u.user_id)
    expect(await (await get("/en/dash", cookie)).text()).toContain("<dialog open")
    expect(await (await get("/api/contacts", cookie)).json()).toEqual({ error: "terms_required" })

    const accepted = await makeUser()
    const c2 = cookieFor(accepted.user_id)
    expect((await get("/api/contacts", c2)).status).toBe(200)
    await activateByHand(accepted.user_id, null)
    expect((await get("/api/contacts", c2)).status).toBe(403)
    expect((await get("/en/dash", c2)).headers.get("location")).toBe("/en/waitlist")
})

test("a cookie of a deleted user is treated as waitlisted", async () => {
    const cookie = cookieFor(2147483000)
    expect((await get("/en/dash", cookie)).headers.get("location")).toBe("/en/waitlist")
    expect((await get("/en/waitlist", cookie)).status).toBe(200)
    expect((await get("/api/contacts", cookie)).status).toBe(403)
})

test("public pages and logout stay open", async () => {
    const cookie = cookieFor((await waitlisted()).user_id)
    for (const path of ["/en/feedback", "/en/pricing"]) expect((await get(path, cookie)).status).toBe(200)
    expect((await app.request("/logout", { method: "POST", headers: { cookie } })).status).toBeLessThan(400)
})
