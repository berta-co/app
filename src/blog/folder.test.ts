import { afterEach, expect, setDefaultTimeout, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import sharp from "sharp"
import { db } from "../../db"
import { memorySpace } from "../media"
import { assertCommitted, publishFolder, pullPost, readFolder } from "./folder"
import { BlogError } from "./schema"
import { history, liveContent } from "./store"

setDefaultTimeout(60_000)

const temps: string[] = []
const slugs: string[] = []
afterEach(async () => {
    for (const dir of temps.splice(0)) await rm(dir, { recursive: true, force: true })
    if (!slugs.length) return
    await db.updateTable("blog_posts").set({ published_revision: null }).where("slug", "in", slugs).execute()
    await db.deleteFrom("blog_posts").where("slug", "in", slugs.splice(0)).execute()
})

const png = (width: number, height: number, b = 0) => sharp({ create: { width, height, channels: 3, background: { r: 10, g: 20, b } } }).png().toBuffer()
const language = { title: "T", description: "D", blocks: [{ type: "shot", walkthrough: "schedule", step: "who" }, { type: "image", src: "chart.png", alt: "A chart" }] }

/** A folder that uses the repository's "schedule" recording and one picture of its own. */
async function folder(files: Record<string, unknown> = {}) {
    const root = await mkdtemp(`${tmpdir()}/blog-`)
    temps.push(root)
    const slug = `folder-${crypto.randomUUID()}`
    slugs.push(slug)
    const dir = `${root}/${slug}`
    const all: Record<string, unknown> = {
        "post.json": { date: "2026-01-02", image: "social.png", walkthroughs: ["schedule"] },
        "en.json": language,
        "he.json": language,
        "es.json": language,
        "pt.json": language,
        "social.png": await png(1200, 630),
        "chart.png": await png(30, 20, 1),
        ...files,
    }
    for (const [name, body] of Object.entries(all)) {
        if (body === null) continue
        await Bun.write(`${dir}/${name}`, body instanceof Uint8Array || typeof body === "string" ? body : JSON.stringify(body))
    }
    return { root, dir, slug }
}
const refusal = async (files: Record<string, unknown>) => {
    const error = await readFolder((await folder(files)).dir).then(() => undefined, (e) => e)
    expect(error).toBeInstanceOf(BlogError)
    return (error as BlogError).message
}

test("publishing uploads every picture under blog/ and stores the post", async () => {
    const space = memorySpace()
    const { dir, slug } = await folder()
    await publishFolder(dir, space)
    const { content, files } = await readFolder(dir)
    expect(await liveContent(slug)).toEqual(content)
    expect([...space.objects.keys()].sort()).toEqual([...files.keys()].map((k) => `blog/${k}`).sort())
    const image = content.text.he!.blocks[1]!
    expect(image).toMatchObject({ type: "image", width: 30, height: 20, alt: "A chart" })
    // Each language has its own recording, with the captions as marks.
    expect(content.walkthroughs.schedule!.he!.slides[0]!.image).not.toBe(content.walkthroughs.schedule!.en.slides[0]!.image)
    expect(JSON.stringify(content.walkthroughs.schedule!.en.slides[0]!.caption)).toContain('{"b":"Scheduling"}')
})

test("a broken file is named", async () => {
    expect(await refusal({ "he.json": "{ nope" })).toStartWith("he.json: not valid JSON")
    expect(await refusal({ "es.json": null })).toBe("es.json: missing")
})

test("pictures are checked", async () => {
    expect(await refusal({ "social.png": await png(600, 315) })).toBe("post.json image: the social picture must be a 1200×630 PNG or JPEG")
    expect(await refusal({ "chart.png": "not a picture" })).toContain("chart.png is not a PNG, JPEG, WebP or AVIF picture")
    expect(await refusal({ "post.json": { date: "2026-01-02", image: "../social.png" } })).toContain("is not a file in the folder")
})

test("a step that a recording does not have is refused, naming the language", async () => {
    expect(await refusal({ "he.json": { ...language, blocks: [{ type: "shot", walkthrough: "schedule", step: "nope" }] } })).toBe('he, block 1: the walkthrough "schedule" has no step "nope"')
    expect(await refusal({ "post.json": { date: "2026-01-02", image: "social.png", walkthroughs: ["nope"] } })).toContain("walkthrough nope (en): missing")
})

test("a failed upload publishes nothing", async () => {
    const { dir, slug } = await folder()
    let uploads = 0
    const space = { ...memorySpace(), put: async () => (++uploads < 3 ? undefined : Promise.reject(new Error("upload failed"))) }
    await expect(publishFolder(dir, space)).rejects.toThrow("upload failed")
    expect(await history(slug)).toEqual([])
})

test("a pulled post publishes as the same post", async () => {
    const space = memorySpace()
    const { root, dir, slug } = await folder()
    await publishFolder(dir, space)
    const stored = await liveContent(slug)
    const pulled = `${root}/pulled/${slug}`
    await pullPost(slug, pulled, space)
    expect((await readFolder(pulled)).content).toEqual(stored as never)
    await expect(pullPost(slug, pulled, space)).rejects.toThrow("already holds a post")
})

test("a post can leave out a language it names, and is pulled the same way", async () => {
    const space = memorySpace()
    const { root, dir, slug } = await folder({ "post.json": { date: "2026-01-02", image: "social.png", walkthroughs: ["schedule"], skip: ["he"] }, "he.json": null })
    await publishFolder(dir, space)
    const stored = (await liveContent(slug)) as { text: object; walkthroughs: { schedule: object } }
    expect(Object.keys(stored.text).sort()).toEqual(["en", "es", "pt"])
    expect(Object.keys(stored.walkthroughs.schedule).sort()).toEqual(["en", "es", "pt"])
    const pulled = `${root}/pulled/${slug}`
    await pullPost(slug, pulled, space)
    expect((await readFolder(pulled)).content).toEqual(stored as never)
})

test("a language is left out only by naming it, never English, and never half", async () => {
    expect(await refusal({ "he.json": null })).toContain("he.json: missing")
    expect(await refusal({ "post.json": { date: "2026-01-02", image: "social.png", skip: ["en"] } })).toContain("skip")
    expect(await refusal({ "post.json": { date: "2026-01-02", image: "social.png", walkthroughs: ["schedule"], skip: ["he"] } })).toContain("he.json: skipped")
})

const git = (dir: string, ...args: string[]) => Bun.$`git -C ${dir} -c user.name=t -c user.email=t@example.com -c commit.gpgsign=false ${args}`.quiet()
const commit = async (dir: string) => {
    await git(dir, "add", "-A")
    await git(dir, "commit", "-qm", "post")
}

test("a folder with anything git does not have is not published", async () => {
    const space = memorySpace()
    const { root, dir, slug } = await folder()
    await git(root, "init", "-q")
    const publish = () => publishFolder(dir, space, () => assertCommitted([dir]))

    await expect(publish()).rejects.toThrow(`${slug}/en.json`) // untracked
    await git(root, "add", "-A")
    await expect(publish()).rejects.toThrow(BlogError) // staged only
    expect(space.objects.size).toBe(0)
    expect(await liveContent(slug)).toBeUndefined()

    await commit(root)
    await publish()
    expect(await liveContent(slug)).toBeDefined()

    await Bun.write(`${dir}/en.json`, JSON.stringify({ ...language, title: "Changed" }))
    await expect(publish()).rejects.toThrow(`${slug}/en.json`) // modified
    await commit(root)

    await Bun.write(`${root}/.gitignore`, "*.png\n")
    await commit(root)
    await Bun.write(`${dir}/new.png`, "x")
    await expect(publish()).rejects.toThrow("new.png") // ignored
})

test("a folder outside a git repository is not published", async () => {
    await expect(assertCommitted([(await folder()).dir])).rejects.toThrow("git")
})

test("what a publish reads is the folder and the recordings it uses", async () => {
    const { dir } = await folder()
    const { sources } = await readFolder(dir)
    expect(sources).toContain(dir)
    for (const lang of ["", "/he", "/es"]) expect(sources.some((s) => s.endsWith(`public/walkthrough${lang}/schedule`))).toBe(true)
})
