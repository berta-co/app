import { afterEach, beforeEach, expect, test } from "bun:test"
import sharp from "sharp"
import { db } from "../db"
import app from "./app"
import { createTemplateImageUpload, NotFoundError } from "./api"
import { memorySpace, setSpace } from "./media"
import { makeSetUpUser as makeUser } from "./test-util"
import { signUpload, verifyUpload } from "./upload-token"

let space: ReturnType<typeof memorySpace>
beforeEach(() => setSpace((space = memorySpace())))
afterEach(() => setSpace(undefined))

const png = (w = 40) => sharp({ create: { width: w, height: 20, channels: 3, background: "#25D366" } }).png().toBuffer()
const tpl = async (user_id: number) => (await db.insertInto("templates").values({ user_id, name: "t", body: "hi", lang: "en" }).returning("template_id").executeTakeFirstOrThrow()).template_id
const put = (url: string, body: RequestInit["body"]) => app.request(new URL(url).pathname, { method: "PUT", body })

test("token round-trips, expires and rejects tampering", () => {
    const t = signUpload(1, 2, 1_000_000)
    expect(verifyUpload(t, 1_000_000)).toEqual({ user_id: 1, template_id: 2 })
    expect(verifyUpload(t, 1_000_000 + 601_000)).toBeNull()
    expect(verifyUpload(t.slice(0, -2) + "xx", 1_000_000)).toBeNull()
    expect(verifyUpload("garbage", 1_000_000)).toBeNull()
    const [payload] = t.split(".")
    expect(verifyUpload(`${payload}.`, 1_000_000)).toBeNull()
})

test("upload URL stores the image for the owner's template", async () => {
    const u = await makeUser()
    const template_id = await tpl(u.user_id)
    const { upload_url } = await createTemplateImageUpload(u.user_id, { template_id }, "https://berta.co")
    expect(upload_url).toStartWith("https://berta.co/upload/template-image/")
    const res = await put(upload_url, await png())
    expect(res.status).toBe(200)
    expect(space.objects.size).toBe(1)
    expect((await db.selectFrom("media").selectAll().where("template_id", "=", template_id).execute())).toHaveLength(1)
})

test("another user's template cannot get an upload URL", async () => {
    const a = await makeUser()
    const b = await makeUser()
    const template_id = await tpl(a.user_id)
    await expect(createTemplateImageUpload(b.user_id, { template_id }, "https://berta.co")).rejects.toBeInstanceOf(NotFoundError)
})

test("bad token, empty body, junk and oversized bodies are rejected", async () => {
    const u = await makeUser()
    const template_id = await tpl(u.user_id)
    const { upload_url } = await createTemplateImageUpload(u.user_id, { template_id }, "http://x")
    expect((await put("http://x/upload/template-image/nope", await png())).status).toBe(401)
    expect((await put(upload_url, "")).status).toBe(400)
    expect((await put(upload_url, "not an image")).status).toBe(400)
    expect((await put(upload_url, Buffer.alloc(1_000_001))).status).toBe(413)
    expect(space.objects.size).toBe(0)
})
