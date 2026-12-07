// Nothing is written (contacts, templates, images) before the user has paired a device.
import { expect, setDefaultTimeout, test } from "bun:test"
import { db } from "../db"
import app from "./app"
import { createMessageImageUpload, createTemplateImageUpload } from "./api"
import { signMessageUpload } from "./upload-token"
import { cookieFor, makeUser } from "./test-util"

setDefaultTimeout(60_000)

const call = (user_id: number, method: string, path: string, body?: unknown) =>
    app.request(path, { method, headers: { cookie: cookieFor(user_id), "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined })

const addDevice = (user_id: number, values: { paired?: boolean; phone_number?: string } = {}) => db.insertInto("devices").values({ user_id, name: "d", ...values }).execute()

const contact = { first_name: "Ann", phone: "972501234567" }
const template = { name: "t", body: "Hi {{first_name}}", lang: "en" }

/** A contact and a template that exist although the user has no device (as after deleting it). */
async function seedContent(user_id: number) {
    const c = await db.insertInto("contacts").values({ user_id, first_name: "Bo", phone: "972501111111" }).returning("contact_id").executeTakeFirstOrThrow()
    const t = await db.insertInto("templates").values({ user_id, ...template, lang: "en" as const }).returning("template_id").executeTakeFirstOrThrow()
    return { ...c, ...t }
}

const writes = ({ contact_id, template_id }: { contact_id: number; template_id: number }): [string, string, unknown?][] => [
    ["POST", "/api/contact", contact],
    ["POST", "/api/contacts", { contacts: [contact] }],
    ["PUT", `/api/contact/${contact_id}`, contact],
    ["POST", "/api/template", template],
    ["PUT", `/api/template/${template_id}`, template],
    ["PUT", `/api/template/${template_id}/image`, { image_base64: "AAAA" }],
]

test("before pairing, contacts and templates cannot be written", async () => {
    const { user_id } = await makeUser()
    const ids = await seedContent(user_id)
    await addDevice(user_id) // added but never scanned
    for (const [method, path, body] of writes(ids)) {
        const res = await call(user_id, method, path, body)
        expect([method, path, res.status, await res.json()]).toEqual([method, path, 409, { error: "device_not_paired" }])
    }
    expect(await db.selectFrom("contacts").select("first_name").where("user_id", "=", user_id).execute()).toEqual([{ first_name: "Bo" }])
    expect(await db.selectFrom("templates").select("template_id").where("user_id", "=", user_id).execute()).toHaveLength(1)
})

test("another user's device does not count", async () => {
    const other = await makeUser()
    await addDevice(other.user_id, { paired: true, phone_number: "972500000000" })
    const { user_id } = await makeUser()
    expect((await call(user_id, "POST", "/api/contact", contact)).status).toBe(409)
})

test("before pairing, reading and deleting still work", async () => {
    const { user_id } = await makeUser()
    const { contact_id, template_id } = await seedContent(user_id)
    expect((await call(user_id, "GET", "/api/contacts")).status).toBe(200)
    expect((await call(user_id, "DELETE", `/api/contact/${contact_id}`)).status).toBe(200)
    expect((await call(user_id, "DELETE", `/api/template/${template_id}`)).status).toBe(200)
})

test("with a paired device the writes work", async () => {
    const { user_id } = await makeUser()
    await addDevice(user_id, { paired: true })
    expect((await call(user_id, "POST", "/api/contact", contact)).status).toBe(201)
    expect((await call(user_id, "POST", "/api/template", template)).status).toBe(201)
})

test("a device that was paired and logged out still counts", async () => {
    const { user_id } = await makeUser()
    await addDevice(user_id, { paired: false, phone_number: "972500000000" })
    expect((await call(user_id, "POST", "/api/contact", contact)).status).toBe(201)
    expect((await call(user_id, "POST", "/api/template", template)).status).toBe(201)
})

test("image uploads are refused before pairing", async () => {
    const { user_id } = await makeUser()
    const { template_id } = await seedContent(user_id)
    const origin = "http://localhost"
    await expect(createTemplateImageUpload(user_id, { template_id }, origin)).rejects.toThrow("pair a WhatsApp device")
    await expect(createMessageImageUpload(user_id, origin)).rejects.toThrow("pair a WhatsApp device")
    // A URL signed earlier does not help once there is no paired device.
    const res = await app.request(`/upload/message-image/${signMessageUpload(user_id)}`, { method: "PUT", body: new Uint8Array([1]) })
    expect(res.status).toBe(409)
})

test("the Google import does not start before pairing", async () => {
    const { user_id } = await makeUser()
    const res = await app.request("/login?contacts=1", { headers: { cookie: cookieFor(user_id) } })
    expect(res.headers.get("location")).toEndWith("/dash#setup")
    await addDevice(user_id, { paired: true })
    const ok = await app.request("/login?contacts=1", { headers: { cookie: cookieFor(user_id) } })
    expect(ok.headers.get("location")).toStartWith("https://accounts.google.com/")
})
