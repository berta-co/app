import { afterAll, beforeAll, expect, setDefaultTimeout, test } from "bun:test"
import { Hono } from "hono"
import { db } from "../db"
import app from "./app"
import { noteChanged, reportChanges } from "./changes"
import { setFcm } from "./push"
import { cookieFor, makeUser } from "./test-util"

setDefaultTimeout(60_000)
const TAB = "abcdef0123456789"

const pem = async () => {
    const kp = await crypto.subtle.generateKey({ name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["sign", "verify"])
    const b64 = Buffer.from(await crypto.subtle.exportKey("pkcs8", kp.privateKey)).toString("base64")
    return `-----BEGIN PRIVATE KEY-----\n${b64.match(/.{1,64}/g)!.join("\n")}\n-----END PRIVATE KEY-----\n`
}

type Data = { stores: string; tab?: string }
const sends: { token: string; data: Data }[] = []
const saved = process.env.FCM_SERVICE_ACCOUNT
beforeAll(async () => {
    process.env.FCM_SERVICE_ACCOUNT = JSON.stringify({ project_id: "proj-x", client_email: "changes@proj-x.iam.gserviceaccount.com", private_key: await pem(), token_uri: "https://oauth2.example/token" })
    setFcm((async (url: string | URL | Request, init?: RequestInit) => {
        if (String(url).includes("oauth2")) return new Response(JSON.stringify({ access_token: "at", expires_in: 3600 }))
        sends.push(JSON.parse(String(init?.body)).message)
        return new Response("{}")
    }) as typeof fetch)
})
afterAll(() => {
    if (saved === undefined) delete process.env.FCM_SERVICE_ACCOUNT
    else process.env.FCM_SERVICE_ACCOUNT = saved
    setFcm(null)
})

/** A user with one browser registered for pushes. */
const userWithToken = async () => {
    const u = await makeUser()
    const token = `t-${crypto.randomUUID()}`
    await db.insertInto("push_tokens").values({ token, user_id: u.user_id }).execute()
    return { user_id: u.user_id, token }
}
/** The pushes are fire-and-forget: wait for one that matches. makeUser's own ping may arrive too, so never assume the first. */
const pushed = async (token: string, stores: string): Promise<Data> => {
    for (let i = 0; i < 200; i++) {
        const hit = sends.find((s) => s.token === token && s.data.stores === stores)
        if (hit) return hit.data
        await Bun.sleep(10)
    }
    throw new Error(`no push for ${stores}`)
}
const call = (user_id: number, method: string, path: string, json?: unknown, tab: string | null = TAB) =>
    app.request(path, {
        method,
        headers: { cookie: cookieFor(user_id), ...(tab === null ? {} : { "x-tab": tab }), ...(json === undefined ? {} : { "content-type": "application/json" }) },
        body: json === undefined ? undefined : JSON.stringify(json),
    })

test("a dashboard write names the changed stores and its pushes carry the tab id", async () => {
    const u = await userWithToken()
    const res = await call(u.user_id, "PUT", "/api/timezone", { timezone: "Asia/Tokyo" })
    expect(res.status).toBe(200)
    expect(res.headers.get("x-changed")!.split(",").sort()).toEqual(["me", "schedules"])
    const data = await pushed(u.token, "me,schedules")
    expect(data).toEqual({ stores: "me,schedules", tab: TAB })
    // FCM rejects the whole message if a data key is one of its reserved words.
    for (const key of Object.keys(data)) expect(key).not.toMatch(/^(from|message_type)$|^(google|gcm)/)
})

test("/dash writes report too", async () => {
    const u = await userWithToken()
    const res = await call(u.user_id, "POST", "/dash/devices", { name: "d" })
    expect(res.status).toBe(201)
    expect(res.headers.get("x-changed")).toBe("devices")
    expect(await pushed(u.token, "devices")).toEqual({ stores: "devices", tab: TAB })
})

test("reads and failed writes have no X-Changed", async () => {
    const u = await makeUser()
    const get = await call(u.user_id, "GET", "/api/contacts")
    const missing = await call(u.user_id, "DELETE", "/api/contact/999999999")
    expect(missing.status).toBe(404)
    expect(get.headers.get("x-changed")).toBeNull()
    expect(missing.headers.get("x-changed")).toBeNull()
})

test("a malformed or missing X-Tab is not copied into the push", async () => {
    for (const tab of ["x", "a".repeat(33), "abc,def;ghij", null]) {
        const u = await userWithToken()
        await call(u.user_id, "POST", "/dash/devices", { name: "d" }, tab)
        expect(await pushed(u.token, "devices")).toEqual({ stores: "devices" })
    }
})

test("only the request's user is recorded, and nothing after the response", async () => {
    let other: string | undefined = "unset"
    let own: string | undefined
    let late: Promise<string | undefined> | undefined
    const mini = new Hono<{ Variables: { user_id: number } }>()
        .use("*", async (c, next) => (c.set("user_id", 1), await next()))
        .use("*", reportChanges)
        .post("/", (c) => {
            other = noteChanged(2, ["apps"])
            own = noteChanged(1, ["me"])
            noteChanged(1, ["me"])
            late = new Promise((resolve) => setTimeout(() => resolve(noteChanged(1, ["apps"])), 5))
            return c.json({})
        })
    const res = await mini.request("/", { method: "POST", headers: { "x-tab": TAB } })
    expect(res.headers.get("x-changed")).toBe("me")
    expect(other).toBeUndefined()
    expect(own).toBe(TAB)
    expect(await late!).toBeUndefined()
})

test("outside a request noteChanged records nothing and returns undefined", () => {
    expect(noteChanged(1, ["me"])).toBeUndefined()
})
