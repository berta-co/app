// The admin panel (/admin): only the account in ADMIN_EMAIL, per-user quotas and the limit on active users.
import { emailLimits } from "./email-limits"
import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { CreditSource, db } from "../db"
import app from "./app"
import { BASE } from "./limits"
import { assertCanAdd, getBalance, getUsage, assertCanSend, LimitError } from "./quota"
import { cookieFor, makeUser } from "./test-util"
import { setMaxActive, waitlistStatus } from "./waitlist"

const emailOf = async (user_id: number) => (await db.selectFrom("users").select("email").where("user_id", "=", user_id).executeTakeFirstOrThrow()).email

let admin: number
let before: string | undefined
let max: number
beforeAll(async () => {
    admin = (await makeUser()).user_id
    before = process.env.ADMIN_EMAIL
    process.env.ADMIN_EMAIL = (await emailOf(admin)).toUpperCase() // the comparison ignores case
    max = (await waitlistStatus()).max
})
afterAll(async () => {
    if (before === undefined) delete process.env.ADMIN_EMAIL
    else process.env.ADMIN_EMAIL = before
    await setMaxActive(max)
})

const get = (path: string, user?: number) => app.request(path, { headers: user === undefined ? {} : { cookie: cookieFor(user) } })
const post = (path: string, fields: Record<string, string>, user: number | null = admin, headers: Record<string, string> = {}) =>
    app.request(path, { method: "POST", headers: { ...(user === null ? {} : { cookie: cookieFor(user) }), "content-type": "application/x-www-form-urlencoded", "sec-fetch-site": "same-origin", ...headers }, body: new URLSearchParams(fields) })

/** The limits form as the page sends it: every limit as shown (`was_*`), with `changes` typed in. */
async function setLimits(user_id: number, changes: Partial<Record<keyof typeof BASE, string>>, shown?: Awaited<ReturnType<typeof getUsage>>) {
    const usage = shown ?? (await getUsage(user_id))
    const fields: Record<string, string> = {}
    for (const r of Object.keys(BASE) as (keyof typeof BASE)[]) {
        fields[`was_${r}`] = String(usage[r].limit)
        fields[r] = changes[r] ?? String(usage[r].limit)
    }
    return post(`/admin/users/${user_id}/limits`, fields)
}

const buy = async (user_id: number, amount: number) => {
    const payment_id = `pay_admin_${crypto.randomUUID()}`
    await db.insertInto("payments").values({ payment_id, user_id, product_id: "p" }).execute()
    await db.insertInto("limit_purchases").values({ user_id, resource: "contacts", amount, payment_id }).execute()
}

describe("access", () => {
    test("anyone but the admin gets 404, and writes change nothing", async () => {
        const other = (await makeUser()).user_id
        for (const who of [undefined, other]) {
            expect((await get("/admin", who)).status).toBe(404)
            expect((await get(`/admin/users/${other}`, who)).status).toBe(404)
            expect((await post("/admin/max-users", { max: "999" }, who ?? null)).status).toBe(404)
            expect((await post(`/admin/users/${other}/credits`, { credits: "5" }, who ?? null)).status).toBe(404)
            expect((await post(`/admin/users/${other}/limits`, { contacts: "999", was_contacts: "50" }, who ?? null)).status).toBe(404)
        }
        expect((await waitlistStatus()).max).toBe(max)
        expect((await getUsage(other)).contacts.limit).toBe(BASE.contacts)
    })

    test("without ADMIN_EMAIL nobody is the admin", async () => {
        const email = process.env.ADMIN_EMAIL
        delete process.env.ADMIN_EMAIL
        try {
            expect((await get("/admin", admin)).status).toBe(404)
        } finally {
            process.env.ADMIN_EMAIL = email
        }
    })

    test("a cross-origin write is rejected", async () => {
        const res = await post("/admin/max-users", { max: "999" }, admin, { "sec-fetch-site": "cross-site", origin: "https://evil.example" })
        expect(res.status).toBe(403)
        expect((await waitlistStatus()).max).toBe(max)
    })
})

test("the home page has the waitlist numbers, and is never cached or indexed", async () => {
    const res = await get("/admin", admin)
    expect(res.status).toBe(200)
    expect(res.headers.get("cache-control")).toBe("no-store")
    expect(res.headers.get("x-robots-tag")).toBe("noindex")
    const html = await res.text()
    expect(html).toContain(`name="max"`)
    expect(html).toContain(`value="${max}"`)
    expect(html.match(/<table/g)).toHaveLength(1) // the emails: no lists of users
})

test("a user is opened by email", async () => {
    const user = (await makeUser()).user_id
    const email = await emailOf(user)
    expect(await (await get("/admin", admin)).text()).toContain(`<option value="${email}"`)
    const found = await get(`/admin/users?email=${encodeURIComponent(` ${email.toUpperCase()} `)}`, admin)
    expect([found.status, found.headers.get("location")]).toEqual([303, `/admin/users/${user}`])
    expect((await get("/admin/users?email=nobody@example.com", admin)).headers.get("location")).toBe("/admin?error=1")
    expect((await get(`/admin/users?email=${encodeURIComponent(email)}`, user)).status).toBe(404)
})

test("the home page shows the visitor address that analytics would send", async () => {
    const seen = await app.request("/admin", { headers: { cookie: cookieFor(admin), "cf-connecting-ip": "203.0.113.7" } })
    expect(await seen.text()).toContain("Your IP address as the server sees it: 203.0.113.7")
    expect(await (await get("/admin", admin)).text()).toContain("Your IP address as the server sees it: unknown")
})

test("the limit on active users is set from the page; a bad number changes nothing", async () => {
    const res = await post("/admin/max-users", { max: "123" })
    expect(res.status).toBe(303)
    expect(res.headers.get("location")).toBe("/admin?saved=1")
    expect((await waitlistStatus()).max).toBe(123)
    for (const bad of ["", " ", "-1", "1.5", "x", "1000001"]) {
        expect((await post("/admin/max-users", { max: bad })).headers.get("location")).toBe("/admin?error=1")
    }
    expect((await waitlistStatus()).max).toBe(123)
})

describe("a user's quotas", () => {
    test("a limit can be raised, lowered and put back", async () => {
        const u = (await makeUser()).user_id
        expect((await setLimits(u, { contacts: "75", templates: "1", devices: "0" })).headers.get("location")).toBe(`/admin/users/${u}?saved=1`)
        let usage = await getUsage(u)
        expect([usage.contacts.limit, usage.templates.limit, usage.schedules.limit, usage.devices.limit]).toEqual([75, 1, BASE.schedules, 0])
        expect(usage.contacts.purchased).toBe(0) // not a purchase
        await expect(assertCanAdd(u, "devices")).rejects.toBeInstanceOf(LimitError)
        await setLimits(u, { contacts: String(BASE.contacts), templates: String(BASE.templates), devices: String(BASE.devices) })
        usage = await getUsage(u)
        expect(usage.contacts.limit).toBe(BASE.contacts)
        expect(await db.selectFrom("limit_adjustments").selectAll().where("user_id", "=", u).execute()).toEqual([])
    })

    test("a later purchase adds to the changed limit, and a refund never takes it below zero", async () => {
        const u = (await makeUser()).user_id
        await buy(u, 50)
        await setLimits(u, { contacts: "10" })
        await buy(u, 50)
        expect((await getUsage(u)).contacts.limit).toBe(60)
        await db.deleteFrom("limit_purchases").where("user_id", "=", u).execute() // refunds
        expect((await getUsage(u)).contacts.limit).toBe(0)
    })

    test("a field left as shown does not undo a purchase made while the page was open", async () => {
        const u = (await makeUser()).user_id
        const shown = await getUsage(u)
        await buy(u, 50)
        await setLimits(u, { templates: "8" }, shown)
        const usage = await getUsage(u)
        expect([usage.contacts.limit, usage.templates.limit]).toEqual([BASE.contacts + 50, 8])
    })

    test("a bad limit saves nothing", async () => {
        const u = (await makeUser()).user_id
        for (const bad of ["", "-1", "2.5", "many", "100001"]) {
            expect((await setLimits(u, { contacts: "60", templates: bad })).headers.get("location")).toBe(`/admin/users/${u}?error=1`)
        }
        expect((await getUsage(u)).contacts.limit).toBe(BASE.contacts)
    })

    test("a 24 hour message limit of 0 stops sending", async () => {
        const u = (await makeUser()).user_id
        await assertCanSend(u)
        await setLimits(u, { daily_messages: "0" })
        await expect(assertCanSend(u)).rejects.toMatchObject({ resource: "daily_messages", limit: 0 })
    })

    test("credits are gifted with a note", async () => {
        const u = (await makeUser()).user_id
        const balance = await getBalance(u)
        expect((await post(`/admin/users/${u}/credits`, { credits: "30", note: " thanks " })).headers.get("location")).toBe(`/admin/users/${u}?saved=1`)
        expect(await getBalance(u)).toBe(balance + 30)
        const pack = await db.selectFrom("credit_packs").select(["credits", "note"]).where("user_id", "=", u).where("source", "=", CreditSource.gift).executeTakeFirstOrThrow()
        expect(pack).toEqual({ credits: 30, note: "thanks" })
        for (const bad of ["0", "-5", "1.5", "", "100001"]) {
            expect((await post(`/admin/users/${u}/credits`, { credits: bad })).headers.get("location")).toBe(`/admin/users/${u}?error=1`)
        }
        expect(await getBalance(u)).toBe(balance + 30)
    })

    test("the user's page shows their quotas; an unknown user is 404", async () => {
        const u = (await makeUser()).user_id
        await setLimits(u, { contacts: "77" })
        const html = await (await get(`/admin/users/${u}`, admin)).text()
        expect(html).toContain(await emailOf(u))
        expect(html).toContain(`name="contacts" value="77"`)
        for (const path of ["/admin/users/999999999", "/admin/users/abc", "/admin/users/99999999999999999999"]) expect((await get(path, admin)).status).toBe(404)
        expect((await post("/admin/users/999999999/credits", { credits: "5" })).status).toBe(404)
        expect((await post("/admin/users/999999999/limits", {})).status).toBe(404)
    })
})

test("the home page lists the emails, and their daily limits are saved from it; a bad number changes nothing", async () => {
    const home = await (await get("/admin", admin)).text()
    expect(home).toContain("Set up from your phone")
    expect(home).toContain('name="limit_0"')
    expect(home).toContain('target="_blank"')
    expect((await post("/admin/emails", { limit_0: "90", limit_14: "50" })).headers.get("location")).toBe("/admin?saved=1")
    expect([...(await emailLimits())].sort()).toEqual([[0, 90], [14, 50]])
    expect((await post("/admin/emails", { limit_0: "", limit_14: "-1" })).headers.get("location")).toBe("/admin?error=1")
    expect((await emailLimits()).get(0)).toBe(90)
    expect((await post("/admin/emails", { limit_0: "1" }, (await makeUser()).user_id)).status).toBe(404)
    await db.deleteFrom("email_limits").execute()
})
