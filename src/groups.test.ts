// WhatsApp groups: fetched through the worker (a stand-in here) for a credit, added by their signed token, limited.
import { afterAll, beforeEach, expect, test } from "bun:test"
import sharp from "sharp"
import { db, CreditSource } from "../db"
import app from "./app"
import { NotFoundError, TooSoonError, ValidationError, WhatsAppUnavailableError, DeviceNotPairedError, addGroup, deleteGroup, getGroups, listGroups } from "./api"
import { setIconDownload } from "./group-icon"
import { BASE } from "./limits"
import { Notification } from "./notifications"
import { LimitError, getBalance, getUsage } from "./quota"
import { signGroup } from "./upload-token"
import { setWorkerUrl } from "./worker-client"
import { seedSchedule } from "./test-seed"
import { cookieFor, makeUser, quietConsole, spendCredits } from "./test-util"

quietConsole()

type Reply = { status?: number; body: unknown }
let list: Reply
let icon: Reply
const asked: { path: string; body: any }[] = []
const worker = Bun.serve({
    port: 0,
    async fetch(req) {
        const path = new URL(req.url).pathname
        asked.push({ path, body: await req.json() })
        const reply = path === "/v1/groups" ? list : icon
        return Response.json(reply.body, { status: reply.status ?? 200 })
    },
})
const png = await sharp({ create: { width: 200, height: 200, channels: 3, background: "red" } }).png().toBuffer()
beforeEach(() => {
    setWorkerUrl(`http://localhost:${worker.port}`)
    setIconDownload(async () => png)
    asked.length = 0
    list = { body: { groups: [{ wa_id: "1203@g.us", name: "Family", can_send: true }, { wa_id: "1204@g.us", name: "News", can_send: false }] } }
    icon = { body: { url: "https://pps.whatsapp.net/x.jpg" } }
})
afterAll(() => {
    setWorkerUrl()
    setIconDownload()
    worker.stop(true)
})

async function user() {
    const { user_id } = await makeUser()
    const { device_id } = await db.insertInto("devices").values({ user_id, name: "Phone", paired: true }).returning("device_id").executeTakeFirstOrThrow()
    return { user_id, device_id }
}

test("a fetch costs one credit and gives a token only for groups the number may send to", async () => {
    const u = await user()
    const before = await getBalance(u.user_id)
    const out = await getGroups(u.user_id, { device_id: u.device_id })
    expect(out.credits).toEqual({ charged: 1, balance: before - 1 })
    expect(await getBalance(u.user_id)).toBe(before - 1)
    expect(out.groups.map((g) => [g.name, g.can_send, g.group_id, g.token !== null])).toEqual([["Family", true, null, true], ["News", false, null, false]])
    expect(await listGroups(u.user_id)).toEqual([])
    const pack = await db.selectFrom("credit_packs").select("credits").where("user_id", "=", u.user_id).where("source", "=", CreditSource.groups).execute()
    expect(pack).toEqual([{ credits: -1 }])
})

test("a fetch that fails is free", async () => {
    const u = await user()
    const before = await getBalance(u.user_id)
    for (const [status, error, type] of [[429, "too_soon", TooSoonError], [409, "device_unpaired", DeviceNotPairedError], [502, "session_unavailable", WhatsAppUnavailableError]] as const) {
        list = { status, body: { error } }
        await expect(getGroups(u.user_id, { device_id: u.device_id })).rejects.toBeInstanceOf(type)
    }
    expect(await getBalance(u.user_id)).toBe(before)
})

test("a fetch needs a credit, an owned and paired device, and asks WhatsApp nothing without them", async () => {
    const u = await user()
    const other = await user()
    await expect(getGroups(u.user_id, { device_id: other.device_id })).rejects.toBeInstanceOf(NotFoundError)
    await spendCredits(u.user_id, await getBalance(u.user_id))
    await expect(getGroups(u.user_id, { device_id: u.device_id })).rejects.toBeInstanceOf(LimitError)
    await db.updateTable("devices").set({ paired: false }).where("device_id", "=", u.device_id).execute()
    await expect(getGroups(u.user_id, { device_id: u.device_id })).rejects.toBeInstanceOf(DeviceNotPairedError)
    expect(asked).toEqual([])
})

test("the fetch that uses the last credit pauses the schedules", async () => {
    const s = await seedSchedule()
    await spendCredits(s.user_id, (await getBalance(s.user_id)) - 1)
    await getGroups(s.user_id, { device_id: s.device_id })
    const row = await db.selectFrom("schedules").select("active").where("schedule_id", "=", s.schedule_id).executeTakeFirstOrThrow()
    expect(row.active).toBe(false)
    expect(await db.selectFrom("notifications").select("type").where("user_id", "=", s.user_id).execute()).toEqual([{ type: Notification.OutOfCredits }])
})

test("add stores the group with a small picture; adding it again updates it; delete removes it", async () => {
    const u = await user()
    const [family] = (await getGroups(u.user_id, { device_id: u.device_id })).groups
    const added = await addGroup(u.user_id, { token: family!.token! })
    expect(added).toMatchObject({ name: "Family", device_id: u.device_id, device_name: "Phone", has_icon: true })
    const url = `/dash/groups/${added.group_id}/icon`
    const res = await app.request(url, { headers: { cookie: cookieFor(u.user_id) } })
    expect(res.headers.get("content-type")).toBe("image/avif")
    expect(await sharp(Buffer.from(await res.arrayBuffer())).metadata()).toMatchObject({ width: 96, height: 96 })
    expect((await app.request(url, { headers: { cookie: cookieFor((await makeUser()).user_id) } })).status).toBe(404)

    // The picture was removed in WhatsApp, and the name changed.
    icon = { body: { url: null } }
    const again = await addGroup(u.user_id, { token: signGroup(u.user_id, { device_id: u.device_id, wa_id: "1203@g.us", name: "Family 2" }) })
    expect(again).toMatchObject({ group_id: added.group_id, name: "Family 2", has_icon: false })
    expect(await listGroups(u.user_id)).toHaveLength(1)

    await expect(deleteGroup((await makeUser()).user_id, { group_id: added.group_id })).rejects.toBeInstanceOf(NotFoundError)
    expect(await deleteGroup(u.user_id, { group_id: added.group_id })).toEqual({ deleted: true })
    expect(await listGroups(u.user_id)).toEqual([])
})

test("a picture that cannot be had does not stop the add, and keeps the one there is", async () => {
    const u = await user()
    const token = signGroup(u.user_id, { device_id: u.device_id, wa_id: "1203@g.us", name: "Family" })
    await addGroup(u.user_id, { token })
    icon = { status: 502, body: { error: "session_unavailable" } }
    expect(await addGroup(u.user_id, { token })).toMatchObject({ has_icon: true })
    expect(await addGroup(u.user_id, { token: signGroup(u.user_id, { device_id: u.device_id, wa_id: "9@g.us", name: "Other" }) })).toMatchObject({ has_icon: false })
})

test("a fetch brings the names of imported groups up to date", async () => {
    const u = await user()
    await addGroup(u.user_id, { token: signGroup(u.user_id, { device_id: u.device_id, wa_id: "1203@g.us", name: "Old name" }) })
    const out = await getGroups(u.user_id, { device_id: u.device_id })
    expect(out.groups[0]!.group_id).toBe((await listGroups(u.user_id))[0]!.group_id)
    expect((await listGroups(u.user_id))[0]!.name).toBe("Family")
})

test("names are cut to what a template's {{first_name}} allows, never through a character", async () => {
    const u = await user()
    list = { body: { groups: [{ wa_id: "1@g.us", name: "a".repeat(63) + "😀", can_send: true }, { wa_id: "2@g.us", name: "  ", can_send: true }] } }
    expect((await getGroups(u.user_id, { device_id: u.device_id })).groups.map((g) => g.name)).toEqual(["a".repeat(63), "2"])
})

test("only the user's own unforged token adds a group", async () => {
    const u = await user()
    const other = await user()
    const token = signGroup(other.user_id, { device_id: other.device_id, wa_id: "1@g.us", name: "x" })
    await expect(addGroup(u.user_id, { token })).rejects.toBeInstanceOf(ValidationError)
    await expect(addGroup(u.user_id, { token: "abc.def" })).rejects.toBeInstanceOf(ValidationError)
    // A signed token naming someone else's device adds nothing.
    await expect(addGroup(u.user_id, { token: signGroup(u.user_id, { device_id: other.device_id, wa_id: "1@g.us", name: "x" }) })).rejects.toBeInstanceOf(NotFoundError)
})

test("the groups limit: 10, and no more", async () => {
    const u = await user()
    const token = (i: number) => signGroup(u.user_id, { device_id: u.device_id, wa_id: `${i}@g.us`, name: `g${i}` })
    for (let i = 0; i < BASE.groups; i++) await addGroup(u.user_id, { token: token(i) })
    await expect(addGroup(u.user_id, { token: token(99) })).rejects.toMatchObject({ resource: "groups", limit: BASE.groups })
    // One already imported can still be updated.
    await addGroup(u.user_id, { token: token(0) })
    expect((await getUsage(u.user_id)).groups.used).toBe(BASE.groups)
})

test("the web routes: fetch, add, list, delete", async () => {
    const u = await user()
    const call = (method: string, path: string, body?: unknown) => app.request(path, { method, headers: { cookie: cookieFor(u.user_id), "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined })
    const fetched = (await (await call("POST", "/api/groups/fetch", { device_id: u.device_id })).json()) as any
    expect((await call("POST", "/api/group", { token: fetched.groups[0].token })).status).toBe(201)
    const [row] = (await (await call("GET", "/api/groups")).json()) as any[]
    expect(row.name).toBe("Family")
    list = { status: 429, body: { error: "too_soon" } }
    expect((await call("POST", "/api/groups/fetch", { device_id: u.device_id })).status).toBe(429)
    expect((await call("DELETE", `/api/group/${row.group_id}`)).status).toBe(200)
})
