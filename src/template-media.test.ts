import { afterEach, beforeEach, expect, test } from "bun:test"
import sharp from "sharp"
import { db } from "../db"
import { deleteTemplate, deleteTemplateImage, listTemplates, NotFoundError, setTemplateImage } from "./api"
import { MEDIA_KEY, MediaError, memorySpace, mediaKey, setSpace } from "./media"
import { makeSetUpUser as makeUser } from "./test-util"

let space: ReturnType<typeof memorySpace>
beforeEach(() => setSpace((space = memorySpace())))
afterEach(() => setSpace(undefined))

// A random colour per picture: identical images share one object, also across tests.
const img = async (w = 100) => (await sharp({ create: { width: w, height: 50, channels: 3, background: { r: Math.random() * 255, g: Math.random() * 255, b: Math.random() * 255 } } }).png().toBuffer()).toString("base64")
const tpl = async (user_id: number) => (await db.insertInto("templates").values({ user_id, name: "t", body: "hi", lang: "en" }).returning("template_id").executeTakeFirstOrThrow()).template_id
const mediaRows = (user_id: number) => db.selectFrom("media").selectAll().where("user_id", "=", user_id).execute()

test("set stores the object and a row", async () => {
    const u = await makeUser()
    const template_id = await tpl(u.user_id)
    const r = await setTemplateImage(u.user_id, { template_id, image_base64: await img() })
    expect(r.template_id).toBe(template_id)
    expect(r.url).toEndWith(r.media)
    expect(space.objects.has(r.media)).toBe(true)
    expect(await mediaRows(u.user_id)).toHaveLength(1)
})

test("set again replaces: old object gone, one row", async () => {
    const u = await makeUser()
    const template_id = await tpl(u.user_id)
    const a = await setTemplateImage(u.user_id, { template_id, image_base64: await img() })
    const b = await setTemplateImage(u.user_id, { template_id, image_base64: await img(120) })
    expect(b.media).not.toBe(a.media)
    expect([...space.objects.keys()]).toEqual([b.media])
    expect(await mediaRows(u.user_id)).toHaveLength(1)
})

test("a corrupt image changes nothing", async () => {
    const u = await makeUser()
    const template_id = await tpl(u.user_id)
    const a = await setTemplateImage(u.user_id, { template_id, image_base64: await img() })
    await expect(setTemplateImage(u.user_id, { template_id, image_base64: Buffer.from("nope").toString("base64") })).rejects.toBeInstanceOf(MediaError)
    expect([...space.objects.keys()]).toEqual([a.media])
    expect(mediaKey((await mediaRows(u.user_id))[0]!)).toBe(a.media)
})

test("an upload failure keeps the old image and leaves no orphan", async () => {
    const u = await makeUser()
    const template_id = await tpl(u.user_id)
    const a = await setTemplateImage(u.user_id, { template_id, image_base64: await img() })
    space.put = async () => { throw new Error("space down") }
    await expect(setTemplateImage(u.user_id, { template_id, image_base64: await img(120) })).rejects.toThrow("space down")
    expect([...space.objects.keys()]).toEqual([a.media])
    expect(mediaKey((await mediaRows(u.user_id))[0]!)).toBe(a.media)
})

test("another user's template is a 404 and stores nothing", async () => {
    const a = await makeUser()
    const b = await makeUser()
    const template_id = await tpl(a.user_id)
    await expect(setTemplateImage(b.user_id, { template_id, image_base64: await img() })).rejects.toBeInstanceOf(NotFoundError)
    expect(space.objects.size).toBe(0)
    await expect(deleteTemplateImage(b.user_id, { template_id })).rejects.toBeInstanceOf(NotFoundError)
})

test("deleteTemplateImage removes the object, then the row", async () => {
    const u = await makeUser()
    const template_id = await tpl(u.user_id)
    await setTemplateImage(u.user_id, { template_id, image_base64: await img() })
    expect(await deleteTemplateImage(u.user_id, { template_id })).toEqual({ deleted: true })
    expect(space.objects.size).toBe(0)
    expect(await mediaRows(u.user_id)).toHaveLength(0)
})

test("deleteTemplate removes the template's object first", async () => {
    const u = await makeUser()
    const template_id = await tpl(u.user_id)
    await setTemplateImage(u.user_id, { template_id, image_base64: await img() })
    await deleteTemplate(u.user_id, { template_id })
    expect(space.objects.size).toBe(0)
    expect(await mediaRows(u.user_id)).toHaveLength(0)
})

test("if the Space delete fails, the template and row are kept", async () => {
    const u = await makeUser()
    const template_id = await tpl(u.user_id)
    await setTemplateImage(u.user_id, { template_id, image_base64: await img() })
    space.delete = async () => { throw new Error("space down") }
    await expect(deleteTemplate(u.user_id, { template_id })).rejects.toThrow("space down")
    expect(await mediaRows(u.user_id)).toHaveLength(1)
    expect(await db.selectFrom("templates").select("template_id").where("template_id", "=", template_id).execute()).toHaveLength(1)
})

test("listTemplates shows the image", async () => {
    const u = await makeUser()
    const withImg = await tpl(u.user_id)
    const without = await tpl(u.user_id)
    const r = await setTemplateImage(u.user_id, { template_id: withImg, image_base64: await img() })
    const rows = await listTemplates(u.user_id, "http://localhost")
    expect(rows.find((t) => t.template_id === withImg)).toMatchObject({ media: r.media, image_url: r.url })
    expect(rows.find((t) => t.template_id === without)).toMatchObject({ media: null, image_url: null })
})

test("identical images share one object, removed only with its last row", async () => {
    const a = await makeUser()
    const b = await makeUser()
    const [ta, tb, ta2] = [await tpl(a.user_id), await tpl(b.user_id), await tpl(a.user_id)]
    const image_base64 = await img(70)
    const first = await setTemplateImage(a.user_id, { template_id: ta, image_base64 })
    expect(first.media).toMatch(MEDIA_KEY)
    for (const [user_id, template_id] of [[b.user_id, tb], [a.user_id, ta2], [a.user_id, ta]] as const) {
        expect((await setTemplateImage(user_id, { template_id, image_base64 })).media).toBe(first.media)
    }
    expect([...space.objects.keys()]).toEqual([first.media])

    await deleteTemplateImage(a.user_id, { template_id: ta })
    await deleteTemplate(b.user_id, { template_id: tb })
    expect(space.objects.has(first.media)).toBe(true) // ta2 still uses it
    const other = await setTemplateImage(a.user_id, { template_id: ta2, image_base64: await img(80) })
    expect([...space.objects.keys()]).toEqual([other.media])
})

test("a failed upload never removes an image another template uses", async () => {
    const u = await makeUser()
    const [one, two] = [await tpl(u.user_id), await tpl(u.user_id)]
    const image_base64 = await img(90)
    const a = await setTemplateImage(u.user_id, { template_id: one, image_base64 })
    space.put = async () => { throw new Error("space down") }
    await expect(setTemplateImage(u.user_id, { template_id: two, image_base64 })).rejects.toThrow("space down")
    expect(space.objects.has(a.media)).toBe(true)
})
