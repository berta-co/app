// send_message with an image: base64 or an uploaded image_id; the object lives as long as its pending run.
import { afterEach, beforeEach, expect, setDefaultTimeout, test } from "bun:test"
import sharp from "sharp"
import { db } from "../db"
import { sweepMedia } from "../job/media-sweep"
import { createMessageImageUpload, deleteTemplate, NotFoundError, sendMessage, setTemplateImage } from "./api"
import app from "./app"
import { setEnqueue } from "./dispatch"
import { MediaError, mediaKey, memorySpace, setSpace } from "./media"
import { recordResult, type QueuedRun } from "./runs"
import { resolve } from "./should-send"
import { cookieFor, makeUser } from "./test-util"
import { signImageId, signMessageUpload, signUpload, verifyImageId, verifyMessageUpload } from "./upload-token"

setDefaultTimeout(60_000)

let space: ReturnType<typeof memorySpace>
let handed: QueuedRun[] = []
beforeEach(() => {
    setSpace((space = memorySpace()))
    handed = []
    setEnqueue(async (runs) => void handed.push(...runs))
})
afterEach(() => {
    setSpace(undefined)
    setEnqueue(null)
})

const png = (width = 40) => sharp({ create: { width, height: 20, channels: 3, background: "#25D366" } }).png().toBuffer()
const b64 = async (width?: number) => (await png(width)).toString("base64")
const setup = async () => {
    const u = await makeUser()
    const d = await db.insertInto("devices").values({ user_id: u.user_id, name: "d", phone_number: "972500000000", paired: true }).returning("device_id").executeTakeFirstOrThrow()
    const c = await db.insertInto("contacts").values({ user_id: u.user_id, first_name: "Dana", phone: "972501234567" }).returning("contact_id").executeTakeFirstOrThrow()
    return { user_id: u.user_id, m: { ...d, ...c, message: "look" } }
}
const post = (user_id: number, body: object) => app.request("/api/send", { method: "POST", headers: { "content-type": "application/json", cookie: cookieFor(user_id) }, body: JSON.stringify(body) })
const queued = (user_id: number) => db.selectFrom("run_at").select(["run_at_id as run_id", "media"]).where("user_id", "=", user_id).execute()
/** The run as the worker processes it. */
const runOf = async (run_id: number) => {
    const r = await db.selectFrom("run_at").select(["user_id", "device_id", "at"]).where("run_at_id", "=", run_id).executeTakeFirstOrThrow()
    return { run_id, user_id: r.user_id, schedule_id: null, device_id: r.device_id!, at: r.at }
}
const upload = async (user_id: number, bytes: Buffer) => {
    const { upload_url } = await createMessageImageUpload(user_id, "http://x")
    return app.request(new URL(upload_url).pathname, { method: "PUT", body: bytes })
}
const later = () => new Date(Date.now() + 2 * 3600_000)

test("base64 image is stored as AVIF, referenced by the queued row and handed to the worker", async () => {
    const s = await setup()
    const res = await post(s.user_id, { ...s.m, image_base64: await b64() })
    expect(res.status).toBe(202)
    const [row] = await queued(s.user_id)
    expect(row!.media).toEndWith(".avif")
    expect([...space.objects.keys()]).toEqual([row!.media!])
    expect(((await res.json()) as { image_url: string }).image_url).toEndWith(row!.media!)
    await Bun.sleep(20)
    expect(handed.map((r) => r.run_id)).toEqual([row!.run_id])
    expect(await resolve(await runOf(row!.run_id))).toMatchObject({ text: "look\n\nberta.co", media: row!.media })
})

test("a text-only send has no image", async () => {
    const s = await setup()
    const out = await sendMessage(s.user_id, s.m)
    expect(out).not.toHaveProperty("image_url")
    expect((await queued(s.user_id))[0]!.media).toBeNull()
})

test("bad images, both inputs and foreign ids queue nothing and leave no object", async () => {
    const s = await setup()
    for (const image_base64 of [Buffer.from("junk").toString("base64"), await b64(1025)]) expect((await post(s.user_id, { ...s.m, image_base64 })).status).toBe(400)
    expect((await post(s.user_id, { ...s.m, image_base64: await b64(), image_id: "x.y" })).status).toBe(400)
    const other = await makeUser()
    expect((await post(other.user_id, { ...s.m, image_base64: await b64() })).status).toBe(404)
    expect(await queued(s.user_id)).toEqual([])
    expect(space.objects.size).toBe(0)
    await Bun.sleep(20)
    expect(handed).toEqual([])
})

test("a failing upload queues nothing", async () => {
    const s = await setup()
    setSpace({ ...space, put: async () => { throw new Error("down") } })
    await expect(sendMessage(s.user_id, { ...s.m, image_base64: await b64() })).rejects.toThrow("down")
    expect(await queued(s.user_id)).toEqual([])
})

test("upload URL → image_id → send", async () => {
    const s = await setup()
    const res = await upload(s.user_id, await png())
    expect(res.status).toBe(200)
    const { image_id, expires_in } = (await res.json()) as { image_id: string; expires_in: number }
    expect(expires_in).toBeLessThan(3600)
    const out = await sendMessage(s.user_id, { ...s.m, image_id })
    expect(out.image_url).toEndWith((await queued(s.user_id))[0]!.media!)
})

test("upload route rejects bad tokens, template tokens, junk and oversized bodies", async () => {
    const s = await setup()
    const put = (token: string, body: Buffer) => app.request(`/upload/message-image/${token}`, { method: "PUT", body })
    expect((await put("nope", await png())).status).toBe(401)
    expect((await put(signUpload(s.user_id, 1), await png())).status).toBe(401)
    expect((await upload(s.user_id, Buffer.from("junk"))).status).toBe(400)
    expect((await upload(s.user_id, Buffer.alloc(1_000_001))).status).toBe(413)
    expect(space.objects.size).toBe(0)
})

test("tokens are not interchangeable and expire", () => {
    const up = signMessageUpload(1, 0)
    expect(verifyMessageUpload(up, 0)).toEqual({ user_id: 1 })
    expect(verifyMessageUpload(up, 601_000)).toBeNull()
    const media = { hash: "abcdefgh12345678", type: "avif" as const }
    const id = signImageId(1, media, 0)
    expect(verifyImageId(id, 0)).toEqual({ user_id: 1, media })
    expect(verifyImageId(id, 1_801_000)).toBeNull()
    expect(verifyImageId(up, 0)).toBeNull()
    expect(verifyMessageUpload(id, 0)).toBeNull()
})

// Width 57 is used here only: a queued row of another test (same database) would keep an identical object alive.
test("foreign, tampered and swept image ids are rejected", async () => {
    const s = await setup()
    const other = await setup()
    const { image_id } = (await (await upload(s.user_id, await png(57))).json()) as { image_id: string }
    await expect(sendMessage(other.user_id, { ...other.m, image_id })).rejects.toBeInstanceOf(MediaError)
    await expect(sendMessage(s.user_id, { ...s.m, image_id: image_id + "a" })).rejects.toBeInstanceOf(MediaError)
    await sweepMedia(later(), space)
    await expect(sendMessage(s.user_id, { ...s.m, image_id })).rejects.toBeInstanceOf(MediaError)
    expect(await queued(s.user_id)).toEqual([])
})

test("another user's device with a valid image_id is not found", async () => {
    const s = await setup()
    const other = await setup()
    const { image_id } = (await (await upload(other.user_id, await png())).json()) as { image_id: string }
    await expect(sendMessage(other.user_id, { ...s.m, image_id })).rejects.toBeInstanceOf(NotFoundError)
})

test("a queued image outlives the sweeper and a template sharing it, and is swept after the send", async () => {
    const s = await setup()
    const t = await db.insertInto("templates").values({ user_id: s.user_id, name: "t", body: "b", lang: "en" }).returning("template_id").executeTakeFirstOrThrow()
    const image_base64 = await b64(33)
    const { media } = await setTemplateImage(s.user_id, { ...t, image_base64 })
    await sendMessage(s.user_id, { ...s.m, image_base64 })
    await deleteTemplate(s.user_id, t)
    await sweepMedia(later(), space)
    expect([...space.objects.keys()]).toEqual([media])
    const [row] = await queued(s.user_id)
    const message = (await resolve(await runOf(row!.run_id)))!
    expect(message.media).toBe(mediaKey({ hash: media.split(".")[0]!, type: "avif" }))
    await recordResult({ run_id: row!.run_id, user_id: s.user_id }, { status: "sent", recipient_name: message.recipient_name, recipient_phone: message.to, body: message.text })
    await sweepMedia(later(), space)
    expect(space.objects.size).toBe(0)
})
