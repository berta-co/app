import { expect, setDefaultTimeout, test } from "bun:test"
import { db } from "../db"
import app from "./app"
import { grantCredits } from "./credits"
import { getApps, getCreditPacks, getCreditsView, getLimitsView } from "./dash-data"
import { bearerFor, cookieFor, makeUser, spendCredits, quietConsole } from "./test-util"
import { CONTACT_NAME_MAX } from "./limits"
import { mediaKey } from "./media"
import { setWorkerUrl } from "./worker-client"

// What the expected failures here log is kept out of the test output.
quietConsole()

setDefaultTimeout(60_000)

test("getCreditsView: a new user has the free credits and is not low", async () => {
    const u = await makeUser()
    expect(await getCreditsView(u.user_id)).toEqual({ balance: 42, granted: 42, low: false, sent_30d: 0, days_left: null, footer: true })
})

test("getCreditPacks lists the newest grant first with a readable source", async () => {
    const u = await makeUser()
    await grantCredits(u.user_id, 5, "thanks")
    const packs = await getCreditPacks(u.user_id)
    expect(packs[0]).toMatchObject({ credits: 5, source: "gift", note: "thanks" })
    expect(packs[1]).toMatchObject({ credits: 42, source: "free", note: null })
    expect(typeof packs[0]!.created_at).toBe("string")
})

test("getCreditPacks returns at most the last 20", async () => {
    const u = await makeUser()
    for (let i = 0; i < 22; i++) await grantCredits(u.user_id, 1)
    expect(await getCreditPacks(u.user_id)).toHaveLength(20)
})

test("getLimitsView: base limits, then bought add-ons raise only their own limit", async () => {
    const u = await makeUser()
    expect(await getLimitsView(u.user_id)).toEqual({ max_contacts: 50, max_groups: 10, bought_groups: 0, max_templates: 5, max_schedules: 50, bought_contacts: 0, bought_templates: 0, bought_schedules: 0, max_devices: 2, bought_devices: 0, max_daily_messages: 50, bought_daily_messages: 0, sent_24h: 0 })
    const payment_id = "pay_" + crypto.randomUUID()
    await db.insertInto("payments").values({ payment_id, user_id: u.user_id, product_id: "prod_test" }).execute()
    await db.insertInto("limit_purchases").values({ user_id: u.user_id, resource: "contacts", amount: 50, payment_id }).execute()
    expect(await getLimitsView(u.user_id)).toMatchObject({ max_contacts: 100, bought_contacts: 50, max_templates: 5, bought_templates: 0 })
})

test("/dash/limits counts the messages sent in the last 24 hours", async () => {
    const u = await makeUser()
    await spendCredits(u.user_id, 3)
    const res = await app.request("/dash/limits", { headers: { cookie: cookieFor(u.user_id) } })
    expect(await res.json()).toMatchObject({ sent_24h: 3, max_daily_messages: 50, bought_daily_messages: 0 })
})

test("getApps returns only the caller's connected apps, oldest first", async () => {
    const a = await makeUser()
    const b = await makeUser()
    await bearerFor(a.user_id)
    expect(await getApps(b.user_id)).toEqual([])
    const apps = await getApps(a.user_id)
    expect(apps).toHaveLength(1)
    expect(apps[0]).toMatchObject({ client_name: "Test app" })
    expect(typeof apps[0]!.client_id).toBe("string")
    expect(typeof apps[0]!.since).toBe("string")
})

test("the read routes need a session and return the same data as the functions", async () => {
    const u = await makeUser()
    for (const path of ["/dash/apps", "/dash/credits", "/dash/credit-packs", "/dash/limits"]) {
        const anon = await app.request(path)
        expect(anon.status).toBe(302) // /dash/* redirects to /login without a session
    }
    const get = async (path: string) => (await app.request(path, { headers: { cookie: cookieFor(u.user_id) } })).json()
    expect(await get("/dash/credits")).toEqual({ balance: 42, granted: 42, low: false, sent_30d: 0, days_left: null, footer: true })
    expect(await get("/dash/limits")).toMatchObject({ max_contacts: 50 })
    expect(await get("/dash/apps")).toEqual([])
    expect(((await get("/dash/credit-packs")) as unknown[]).length).toBe(1)
})

const call = (user_id: number, method: string, path: string, body?: unknown) =>
    app.request(path, { method, headers: { cookie: cookieFor(user_id), "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) })
const devicesOf = (user_id: number) => db.selectFrom("devices").select(["device_id", "name"]).where("user_id", "=", user_id).orderBy("device_id").execute()

test("devices: create, rename and delete over JSON", async () => {
    const u = await makeUser()
    const created = await call(u.user_id, "POST", "/dash/devices", { name: "  My phone " })
    expect(created.status).toBe(201)
    const dev = (await created.json()) as { device_id: number; name: string; phone_number: null; paired: boolean }
    expect(dev).toMatchObject({ name: "My phone", phone_number: null, paired: false })
    const renamed = await call(u.user_id, "PUT", `/dash/devices/${dev.device_id}`, { name: "Work" })
    expect(renamed.status).toBe(200)
    expect(await renamed.json()).toEqual({ device_id: dev.device_id, name: "Work" })
    expect((await devicesOf(u.user_id)).map((d) => d.name)).toEqual(["Work"])
    const del = await call(u.user_id, "DELETE", `/dash/devices/${dev.device_id}`)
    expect(await del.json()).toEqual({ deleted: true })
    expect(await devicesOf(u.user_id)).toEqual([])
})

test("devices: an empty, whitespace or 33-char name is a 400 and creates nothing", async () => {
    const u = await makeUser()
    for (const name of ["", "   ", "x".repeat(33)]) {
        const res = await call(u.user_id, "POST", "/dash/devices", { name })
        expect(res.status).toBe(400)
        expect(await res.json()).toMatchObject({ error: "invalid" })
    }
    expect((await call(u.user_id, "POST", "/dash/devices")).status).toBe(400) // no body at all
    expect(await devicesOf(u.user_id)).toEqual([])
})

test("devices: another user's device is a 404 and stays untouched", async () => {
    const owner = await makeUser()
    const other = await makeUser()
    const dev = (await (await call(owner.user_id, "POST", "/dash/devices", { name: "Mine" })).json()) as { device_id: number }
    const rename = await call(other.user_id, "PUT", `/dash/devices/${dev.device_id}`, { name: "Hacked" })
    expect(rename.status).toBe(404)
    expect(await rename.json()).toEqual({ error: "not_found" })
    expect((await call(other.user_id, "DELETE", `/dash/devices/${dev.device_id}`)).status).toBe(404)
    expect(await devicesOf(owner.user_id)).toEqual([{ device_id: dev.device_id, name: "Mine" }])
    expect((await call(owner.user_id, "DELETE", "/dash/devices/not-a-number")).status).toBe(404)
})

test("apps: disconnect removes only the caller's tokens for that client", async () => {
    const a = await makeUser()
    const b = await makeUser()
    await bearerFor(a.user_id)
    const [app1] = await getApps(a.user_id)
    // The same client also holds a token for user b.
    await db
        .insertInto("oauth_tokens")
        .values({ user_id: b.user_id, client_id: app1!.client_id, access_hash: "h" + crypto.randomUUID(), access_expires_at: new Date(Date.now() + 3600_000), refresh_hash: "r" + crypto.randomUUID(), refresh_expires_at: new Date(Date.now() + 3600_000) })
        .execute()
    expect((await call(b.user_id, "DELETE", `/dash/apps/${app1!.client_id}`)).status).toBe(200)
    expect(await getApps(b.user_id)).toEqual([])
    expect(await getApps(a.user_id)).toHaveLength(1)
    expect((await call(b.user_id, "DELETE", `/dash/apps/${app1!.client_id}`)).status).toBe(404) // nothing left to remove
    expect(await (await call(a.user_id, "DELETE", `/dash/apps/${app1!.client_id}`)).json()).toEqual({ deleted: true })
    expect(await getApps(a.user_id)).toEqual([])
})

test("the write routes need a session", async () => {
    for (const [method, path] of [["POST", "/dash/devices"], ["PUT", "/dash/devices/1"], ["DELETE", "/dash/devices/1"], ["DELETE", "/dash/apps/x"]] as const) {
        expect((await app.request(path, { method })).status).toBe(302)
    }
})

/** A fake worker for `/v1/test`: records the bodies and answers with `reply`. */
async function withWorker(f: (worker: { got: Record<string, unknown>[]; reply: { status: number; error?: string } }) => Promise<void>) {
    const got: Record<string, unknown>[] = []
    const reply: { status: number; error?: string } = { status: 200 }
    const server = Bun.serve({ port: 0, fetch: async (r) => (got.push((await r.json()) as Record<string, unknown>), Response.json(reply.error ? { error: reply.error } : { ok: true }, { status: reply.status })) })
    setWorkerUrl(`http://localhost:${server.port}`)
    try {
        await f({ got, reply })
    } finally {
        setWorkerUrl()
        server.stop(true)
    }
}
const makeDevice = (user_id: number, paired = true, phone_number = "972501234567") =>
    db.insertInto("devices").values({ user_id, name: `Phone ${phone_number}`, phone_number, paired }).returning("device_id").executeTakeFirstOrThrow()
const makeTemplate = (user_id: number, body: string) =>
    db.insertInto("templates").values({ user_id, name: crypto.randomUUID(), body, lang: "en" }).returning("template_id").executeTakeFirstOrThrow()
const post = (path: string, user_id: number | null, json?: unknown) =>
    app.request(path, {
        method: "POST",
        headers: { "content-type": "application/json", origin: "http://localhost", ...(user_id === null ? {} : { cookie: cookieFor(user_id) }) },
        body: JSON.stringify(json ?? {}),
    })
async function setup(body: string) {
    const { user_id } = await makeUser()
    const { device_id } = await makeDevice(user_id)
    const { template_id } = await makeTemplate(user_id, body)
    return { user_id, device_id, template_id, send: (json: Record<string, unknown> = {}) => post(`/dash/templates/${template_id}/test`, user_id, { device_id, ...json }) }
}

test("template test: sends the rendered template, with its image and the footer, to the device's own number", () =>
    withWorker(async ({ got }) => {
        const t = await setup("Hi {{name}}")
        const image = { hash: "abcdefgh12345678", type: "avif" as const }
        await db.insertInto("media").values({ ...image, user_id: t.user_id, template_id: t.template_id }).execute()
        const res = await t.send({ first_name: " Dana ", last_name: "Cohen", to: "15550000000" })
        expect(res.status).toBe(200)
        expect(await res.json()).toEqual({ ok: true })
        expect(got).toEqual([{ device_id: t.device_id, to: "972501234567", message: "Hi Dana Cohen\n\nberta.co", media: mediaKey(image) }])
    }))

test("template test: no footer after a purchase, no media without an image, the last name is optional", () =>
    withWorker(async ({ got }) => {
        const t = await setup("Hi {{first_name}} {{last_name}}.")
        await db.insertInto("payments").values({ payment_id: "pay_" + crypto.randomUUID(), user_id: t.user_id, product_id: "prod_test" }).execute()
        expect((await t.send({ first_name: "Dana" })).status).toBe(200)
        expect(got).toEqual([{ device_id: t.device_id, to: "972501234567", message: "Hi Dana ." }])
    }))

test("template test: a template without placeholders needs no names", () =>
    withWorker(async ({ got }) => {
        const t = await setup("Hello")
        expect((await t.send()).status).toBe(200)
        expect(got).toHaveLength(1)
    }))

test("template test: rejects a missing, blank or too long name, and a blank message", () =>
    withWorker(async ({ got }) => {
        const t = await setup("Hi {{first_name}}")
        for (const json of [{}, { first_name: "   " }, { first_name: "x".repeat(CONTACT_NAME_MAX + 1) }, { first_name: "Dana", last_name: "x".repeat(CONTACT_NAME_MAX + 1) }, { first_name: "Dana", device_id: "1" }]) {
            const res = await t.send(json)
            expect(res.status).toBe(400)
            expect(await res.json()).toEqual({ error: "invalid" })
        }
        const blank = await setup("{{last_name}}")
        const res = await blank.send({ first_name: "Dana", last_name: "" })
        expect(res.status).toBe(400)
        expect(await res.json()).toEqual({ error: "empty" })
        expect(got).toEqual([])
    }))

test("template test: only the caller's template and paired device, with a session", () =>
    withWorker(async ({ got }) => {
        const mine = await setup("Hello")
        const other = await setup("Hello")
        expect((await post(`/dash/templates/${other.template_id}/test`, mine.user_id, { device_id: mine.device_id })).status).toBe(404)
        expect((await mine.send({ device_id: other.device_id })).status).toBe(404)
        const unpaired = await makeDevice(mine.user_id, false, "972500000000")
        const res = await mine.send({ device_id: unpaired.device_id })
        expect(res.status).toBe(409)
        expect(await res.json()).toEqual({ error: "device_not_paired" })
        expect((await post(`/dash/templates/${mine.template_id}/test`, null, { device_id: mine.device_id })).status).toBe(302)
        expect(got).toEqual([])
    }))

test("template test: records nothing and costs nothing", () =>
    withWorker(async () => {
        const t = await setup("Hello")
        expect((await t.send()).status).toBe(200)
        expect((await getCreditsView(t.user_id)).balance).toBe(42)
        for (const table of ["run_at", "sent"] as const) expect(await db.selectFrom(table).selectAll().where("user_id", "=", t.user_id).execute()).toEqual([])
    }))

test("test sends map worker errors, including an unreachable worker", () =>
    withWorker(async ({ reply }) => {
        const t = await setup("Hello")
        const routes = [() => t.send(), () => post(`/dash/devices/${t.device_id}/test`, t.user_id)]
        const cases = [
            [429, "too_soon", 429, "too_soon"],
            [409, "device_unpaired", 409, "device_not_paired"],
            [502, "send_timeout", 502, "send_failed"],
        ] as const
        for (const [status, error, expected, code] of cases) {
            Object.assign(reply, { status, error })
            for (const send of routes) {
                const res = await send()
                expect([res.status, await res.json()]).toEqual([expected, { error: code }])
            }
        }
        setWorkerUrl("http://localhost:1")
        for (const send of routes) {
            const res = await send()
            expect([res.status, await res.json()]).toEqual([502, { error: "send_failed" }])
        }
    }))
