// Adding and pairing devices through MCP, with a stand-in worker.
import { afterAll, beforeEach, expect, setDefaultTimeout, test } from "bun:test"
import { db } from "../db"
import app from "./app"
import { BASE } from "./limits"
import { acceptTerms } from "./terms"
import { bearerFor, makeUser, quietConsole } from "./test-util"
import { setWorkerUrl } from "./worker-client"

setDefaultTimeout(60_000)
quietConsole()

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
const up = () => setWorkerUrl(`http://localhost:${worker.port}`)
const down = () => setWorkerUrl("http://localhost:1")
beforeEach(() => {
    up()
    asked.length = 0
    code = { body: { code: "ABCD1234", expires_in: 120 } }
    status = { body: { status: "waiting" } }
})
afterAll(() => {
    setWorkerUrl()
    worker.stop(true)
})

/** A tool call of the user's assistant: the parsed result, or the error text. */
async function tool(user_id: number, name: string, args: unknown) {
    const res = await app.request("/mcp", {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: `Bearer ${await bearerFor(user_id)}` },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
    })
    expect(res.status).toBe(200)
    const { result } = (await res.json()) as { result: { isError?: boolean; content: { text: string }[] } }
    const text = result.content[0]!.text
    return result.isError ? { error: text, data: undefined as any } : { error: undefined, data: JSON.parse(text) }
}

async function user({ accepted = true, ...over }: { paired?: boolean; phone_number?: string; accepted?: boolean } = {}) {
    const { user_id } = await makeUser({ acceptTerms: accepted })
    const { device_id } = await db.insertInto("devices").values({ user_id, name: "Phone", ...over }).returning("device_id").executeTakeFirstOrThrow()
    return { user_id, device_id }
}

const devices = (user_id: number) => db.selectFrom("devices").select(["name", "paired"]).where("user_id", "=", user_id).orderBy("device_id").execute()

test("add_device creates an unpaired device for the token's user, before any pairing", async () => {
    const { user_id } = await makeUser()
    const other = await makeUser()
    const { data } = await tool(user_id, "add_device", { name: "  My phone " })
    expect(data).toEqual({ device_id: expect.any(Number), name: "My phone", phone_number: null, paired: false })
    expect(await devices(user_id)).toEqual([{ name: "My phone", paired: false }])
    expect(await devices(other.user_id)).toEqual([])
    expect((await tool(user_id, "add_device", { name: " " })).error).toBeDefined()
})

test("add_device past the limit is a tool error and adds nothing", async () => {
    expect(BASE.devices).toBe(2)
    const { user_id } = await makeUser()
    await tool(user_id, "add_device", { name: "a" })
    await tool(user_id, "add_device", { name: "b" })
    expect((await tool(user_id, "add_device", { name: "c" })).error).toBe("limit reached: devices (2)")
    expect(await devices(user_id)).toHaveLength(2)
})

test("pair_device browser returns the link and asks the worker nothing", async () => {
    const u = await user()
    const { data } = await tool(u.user_id, "pair_device", { device_id: u.device_id, method: "browser" })
    expect(data).toEqual({ method: "browser", url: `http://localhost/dash?pair=${u.device_id}#setup` })
    expect(asked).toEqual([])
})

test("pair_device without a method is refused", async () => {
    const u = await user()
    expect((await tool(u.user_id, "pair_device", { device_id: u.device_id, phone: "+972541234567" })).error).toContain("method")
    expect(asked).toEqual([])
})

test("pair_device code sends the user's phone and returns a dashed code and the warning", async () => {
    const u = await user()
    const { data } = await tool(u.user_id, "pair_device", { device_id: u.device_id, method: "code", phone: "+972 54-123-4567" })
    expect(asked).toEqual([{ path: "/v1/pair", body: { user_id: u.user_id, device_id: u.device_id, phone: "972541234567" } }])
    expect(data).toEqual({
        method: "code",
        code: "ABCD-1234",
        expires_in: 120,
        phone_number: "972541234567",
        instructions: "On the phone with this number open WhatsApp → Linked devices → Link a device → Link with phone number instead, and enter the code.",
        warning: "Enter this code only on your own phone, and never send it to anyone.",
    })
})

test("a re-pairing uses the stored number; a first pairing without one is an error", async () => {
    const again = await user({ phone_number: "972541110000" })
    await tool(again.user_id, "pair_device", { device_id: again.device_id, method: "code" })
    expect(asked[0]!.body.phone).toBe("972541110000")
    asked.length = 0
    const first = await user()
    expect((await tool(first.user_id, "pair_device", { device_id: first.device_id, method: "code" })).error).toBe("give the phone number to pair, in international format, e.g. +972 54 123 4567")
    expect(asked).toEqual([])
})

test("a local number is refused with the international-format message and never reaches the worker", async () => {
    const u = await user()
    expect((await tool(u.user_id, "pair_device", { device_id: u.device_id, method: "code", phone: "054-123-4567" })).error).toContain("international number")
    expect(asked).toEqual([])
})

test("another user's device is not found and a paired one is refused, for both methods", async () => {
    const mine = await user()
    const theirs = await user()
    const paired = await user({ paired: true, phone_number: "972541110001" })
    for (const method of ["browser", "code"]) {
        expect((await tool(mine.user_id, "pair_device", { device_id: theirs.device_id, method, phone: "+972541234567" })).error).toBe("not found")
        expect((await tool(paired.user_id, "pair_device", { device_id: paired.device_id, method })).error).toBe("this device is already paired")
    }
    expect(asked).toEqual([])
})

test("worker errors become plain messages", async () => {
    const u = await user()
    const ask = async (reply: Reply) => ((code = reply), (await tool(u.user_id, "pair_device", { device_id: u.device_id, method: "code", phone: "+972541234567" })).error!)
    const messages = []
    for (const error of ["number_limit", "busy", "rate", "full"]) messages.push(await ask({ status: 429, body: { error } }))
    messages.push(await ask({ status: 502, body: { error: "pairing_failed" } }))
    expect(new Set(messages).size).toBe(5)
    expect(messages).not.toContain("request failed")
    expect(await ask({ status: 409, body: { error: "already_paired" } })).toBe("this device is already paired")
    expect(await ask({ status: 404, body: { error: "not_found" } })).toBe("not found")
    const unavailable = "WhatsApp could not be reached from this device; try again later"
    expect(await ask({ status: 503, body: { error: "session_unavailable" } })).toBe(unavailable)
    down()
    expect(await ask({ body: {} })).toBe(unavailable)
})

test("get_pairing_status: paired from the database even with the worker down; else the worker's answer", async () => {
    const u = await user()
    const check = () => tool(u.user_id, "get_pairing_status", { device_id: u.device_id })
    expect((await check()).data).toEqual({ status: "waiting" })
    expect(asked).toEqual([{ path: "/v1/pair/status", body: { device_id: u.device_id } }])
    status = { body: { status: "failed", code: "timeout" } }
    expect((await check()).data).toEqual({ status: "failed", code: "timeout" })
    down()
    expect((await check()).error).toBe("WhatsApp could not be reached from this device; try again later")
    await db.updateTable("devices").set({ paired: true, phone_number: "972541110002" }).where("device_id", "=", u.device_id).execute()
    expect((await check()).data).toEqual({ status: "paired", phone_number: "972541110002" })
})

test("get_pairing_status for another user's device is not found", async () => {
    const mine = await user()
    const theirs = await user()
    expect((await tool(mine.user_id, "get_pairing_status", { device_id: theirs.device_id })).error).toBe("not found")
    expect(asked).toEqual([])
})

test("a write refused before the first pairing tells the assistant which tools pair", async () => {
    const { user_id } = await makeUser()
    expect((await tool(user_id, "add_contact", { first_name: "Dana", phone: "+972541234567" })).error).toBe("pair a WhatsApp device first: add_device and pair_device here, or the Setup tab of the web app")
})

test("a link code needs the current terms accepted; the browser link does not, as the dashboard asks", async () => {
    const u = await user({ accepted: false })
    const ask = (method: string) => tool(u.user_id, "pair_device", { device_id: u.device_id, method, phone: "+972541234567" })
    const refusal = "accept the terms of service first: open http://localhost/dash, accept them, then try again"
    expect((await ask("code")).error).toBe(refusal)
    await db.insertInto("terms_acceptances").values({ user_id: u.user_id, version: "2000-01-01" }).execute()
    expect((await ask("code")).error).toBe(refusal)
    expect(asked).toEqual([])
    expect((await ask("browser")).data.method).toBe("browser")
    await acceptTerms(u.user_id)
    expect((await ask("code")).data.code).toBe("ABCD-1234")
})
