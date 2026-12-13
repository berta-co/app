import { afterAll, beforeEach, expect, setDefaultTimeout, test } from "bun:test"
import { db } from "../db"
import app from "./app"
import { cookieFor, makeUser, quietConsole } from "./test-util"
import { setWorkerUrl } from "./worker-client"

quietConsole()
setDefaultTimeout(60_000)

type Reply = { status?: number; body: unknown }
let code: Reply
let status: Reply
const asked: { path: string; body: any }[] = []
const worker = Bun.serve({
    port: 0,
    async fetch(req) {
        const path = new URL(req.url).pathname
        asked.push({ path, body: await req.json() })
        const reply = path === "/v1/pair" ? code : status
        return Response.json(reply.body, { status: reply.status ?? 200 })
    },
})
beforeEach(() => {
    setWorkerUrl(`http://localhost:${worker.port}`)
    asked.length = 0
    code = { body: { code: "ABCD1234", expires_in: 120 } }
    status = { body: { status: "waiting" } }
})
afterAll(() => {
    setWorkerUrl()
    worker.stop(true)
})

async function user(paired = false) {
    const { user_id } = await makeUser({ acceptTerms: true })
    const { device_id } = await db.insertInto("devices").values({ user_id, name: "Phone", paired, ...(paired ? { phone_number: "972501234567" } : {}) }).returning("device_id").executeTakeFirstOrThrow()
    return { user_id, device_id }
}
const call = (method: "GET" | "POST", path: string, user_id: number, body?: unknown) =>
    app.request(`/dash/devices${path}`, { method, headers: { "content-type": "application/json", origin: "http://localhost", cookie: cookieFor(user_id) }, body: body === undefined ? undefined : JSON.stringify(body) })

test("pair-code returns the code for a valid phone", async () => {
    const u = await user()
    const res = await call("POST", `/${u.device_id}/pair-code`, u.user_id, { phone: "+972 50 123 4567" })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ code: "ABCD-1234", expires_in: 120 })
    expect(asked[0]!.body.phone).toBe("972501234567")
})

test("pair-code: invalid phone is 400 and the worker is not asked", async () => {
    const u = await user()
    for (const body of [{ phone: "abc" }, {}, null]) {
        const res = await call("POST", `/${u.device_id}/pair-code`, u.user_id, body)
        expect(res.status).toBe(400)
        expect(await res.json()).toEqual({ error: "invalid" })
    }
    expect(asked).toHaveLength(0)
})

test("pair-code maps worker refusals", async () => {
    const u = await user()
    const cases: [string, number, number, string][] = [
        ["number_limit", 429, 429, "rate"],
        ["rate", 429, 429, "rate"],
        ["busy", 429, 429, "busy"],
        ["full", 503, 503, "full"],
        ["pairing_failed", 502, 502, "pairing_failed"],
        ["weird", 500, 502, "unavailable"],
    ]
    for (const [error, workerStatus, expected, mapped] of cases) {
        code = { status: workerStatus, body: { error } }
        const res = await call("POST", `/${u.device_id}/pair-code`, u.user_id, { phone: "972501234567" })
        expect([error, res.status, await res.json()]).toEqual([error, expected, { error: mapped }])
    }
})

test("pair-code: another user's device and a bad id are 404", async () => {
    const a = await user()
    const b = await user()
    expect((await call("POST", `/${a.device_id}/pair-code`, b.user_id, { phone: "972501234567" })).status).toBe(404)
    expect((await call("POST", "/x/pair-code", b.user_id, { phone: "972501234567" })).status).toBe(404)
    expect((await call("GET", `/${a.device_id}/pairing`, b.user_id)).status).toBe(404)
    expect(asked).toHaveLength(0)
})

test("pair-code on a paired device is 409", async () => {
    const u = await user(true)
    const res = await call("POST", `/${u.device_id}/pair-code`, u.user_id, { phone: "972501234567" })
    expect([res.status, await res.json()]).toEqual([409, { error: "already_paired" }])
})

test("pairing mirrors the worker's answer", async () => {
    const u = await user()
    expect(await (await call("GET", `/${u.device_id}/pairing`, u.user_id)).json()).toEqual({ status: "waiting" })
    status = { body: { status: "none" } }
    expect(await (await call("GET", `/${u.device_id}/pairing`, u.user_id)).json()).toEqual({ status: "none" })
    status = { body: { status: "failed", code: "duplicate" } }
    expect(await (await call("GET", `/${u.device_id}/pairing`, u.user_id)).json()).toEqual({ status: "failed", error: "duplicate" })
    await db.updateTable("devices").set({ paired: true, phone_number: "972501234567" }).where("device_id", "=", u.device_id).execute()
    expect(await (await call("GET", `/${u.device_id}/pairing`, u.user_id)).json()).toEqual({ status: "paired" })
})
