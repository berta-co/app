import { expect, setDefaultTimeout, test } from "bun:test"
import { db } from "../db"
import app from "./app"
import { bearerFor, cookieFor, makeSetUpUser, quietConsole } from "./test-util"
import { setWorkerUrl } from "./worker-client"

quietConsole()
setDefaultTimeout(60_000)
const worker = Bun.serve({ port: 0, fetch: () => Response.json({ ok: true }) })
setWorkerUrl(`http://localhost:${worker.port}`)

/** A tool call by an AI assistant: the tool's text, and whether it was refused. */
const tool = async (token: string, name: string, args: unknown = {}) => {
    const res = await app.request("/mcp", {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: `Bearer ${token}` },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
    })
    const { result } = (await res.json()) as { result: { isError?: boolean; content: { text: string }[] } }
    return { refused: !!result.isError, text: result.content[0]!.text }
}
const web = (user_id: number, path: string, body?: unknown) =>
    app.request(path, { method: body === undefined ? "GET" : "POST", headers: { "content-type": "application/json", origin: "http://localhost", cookie: cookieFor(user_id) }, body: body === undefined ? undefined : JSON.stringify(body) })

test("an AI assistant sees nothing of a contact imported from Google, and cannot act on it", async () => {
    const { user_id } = await makeSetUpUser()
    const imported = await web(user_id, "/api/contacts", { google: true, contacts: [{ first_name: "Googly", phone: "+972541230001" }] })
    const google = ((await imported.json()) as { created: { contact_id: number }[] }).created[0]!.contact_id
    const typed = ((await (await web(user_id, "/api/contacts", { contacts: [{ first_name: "Typed", phone: "+972541230002" }] })).json()) as { created: { contact_id: number }[] }).created[0]!.contact_id
    const { device_id } = await db.selectFrom("devices").select("device_id").where("user_id", "=", user_id).executeTakeFirstOrThrow()
    const { template_id } = await db.insertInto("templates").values({ user_id, name: "t", body: "Hi {{first_name}}", lang: "en" }).returning("template_id").executeTakeFirstOrThrow()
    const spec = (contact_id: number, title: string) => ({ title, device_id, contact_id, template_id, dtstart: "2035-01-01T09:00", rrule: "FREQ=YEARLY" })
    const schedule = async (contact_id: number, title: string) => ((await (await web(user_id, "/api/schedule", spec(contact_id, title))).json()) as { schedule_id: number }).schedule_id
    const hidden = await schedule(google, "For Googly")
    await schedule(typed, "For Typed")
    // A sent message and an opt-out of each.
    for (const [contact_id, phone, name] of [[google, "972541230001", "Googly"], [typed, "972541230002", "Typed"]] as const) {
        const { run_at_id } = await db.insertInto("run_at").values({ user_id, device_id, contact_id, body: `Hi ${name}`, recipient_name: name, at: new Date() }).returning("run_at_id").executeTakeFirstOrThrow()
        await db.insertInto("sent").values({ user_id, run_at_id, status: "sent" }).execute()
        await db.insertInto("removals").values({ user_id, phone, sender_phone: "972501111111" }).execute()
    }
    const token = await bearerFor(user_id)

    for (const name of ["list_contacts", "list_schedules", "get_usage", "get_analytics"]) {
        const { text } = await tool(token, name)
        expect([name, text.includes("Typed")]).toEqual([name, true])
        expect([name, /Googly|541230001/.test(text)]).toEqual([name, false])
    }
    const writes: [string, unknown][] = [
        ["edit_contact", { contact_id: google, first_name: "X", phone: "+972541230009" }],
        ["delete_contact", { contact_id: google }],
        ["send_message", { device_id, contact_id: google, message: "hi" }],
        ["add_schedule", spec(google, "n")],
        ["edit_schedule", { schedule_id: hidden, ...spec(typed, "n") }],
        ["set_schedule_active", { schedule_id: hidden, active: false }],
        ["delete_schedule", { schedule_id: hidden }],
    ]
    for (const [name, args] of writes) expect([name, (await tool(token, name, args)).refused]).toEqual([name, true])
    const batch = await tool(token, "add_schedules", { schedules: [spec(google, "n")] })
    expect(JSON.parse(batch.text)).toMatchObject({ created: [], invalid: [{ error: "contact not found" }] })

    // The dashboard is as before.
    for (const path of ["/api/contacts", "/api/schedules"]) expect(await (await web(user_id, path)).text()).toContain("Googly")
})
