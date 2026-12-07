import { afterEach, expect, test } from "bun:test"
import { db } from "../../db"
import { BLOG_RELOAD_MS } from "../limits"
import { fixtureRevision } from "./fixture"
import { BlogError } from "./schema"
import { createPostSource, history, liveContent, loadPublished, publishRevision, rollback, unpublish, type PublishedPost } from "./store"

const slugs: string[] = []
const newSlug = () => {
    const slug = `store-${crypto.randomUUID()}`
    slugs.push(slug)
    return slug
}
afterEach(async () => {
    if (!slugs.length) return
    await db.updateTable("blog_posts").set({ published_revision: null }).where("slug", "in", slugs).execute()
    await db.deleteFrom("blog_posts").where("slug", "in", slugs.splice(0)).execute()
})
const live = async (slug: string) => (await loadPublished()).find((p) => p.slug === slug)

test("publish, update, roll back and unpublish", async () => {
    const slug = newSlug()
    const first = await publishRevision(slug, fixtureRevision({ title: "One" }))
    expect((await live(slug))!.content).toEqual(fixtureRevision({ title: "One" }))
    const second = await publishRevision(slug, fixtureRevision({ title: "Two" }))
    expect((await live(slug))!.content.text.en.title).toBe("Two en")
    await rollback(slug, first)
    expect((await live(slug))!.revision_id).toBe(first)
    expect((await history(slug)).map((r) => [r.revision_id, r.live])).toEqual([[second, false], [first, true]])
    expect(await unpublish(slug)).toBe(true)
    expect(await unpublish(slug)).toBe(false)
    expect(await live(slug)).toBeUndefined()
    expect(await liveContent(slug)).toBeUndefined()
    expect(await history(slug)).toHaveLength(2)
})

test("an invalid post or slug adds nothing", async () => {
    const slug = newSlug()
    await expect(publishRevision(slug, { version: 1 })).rejects.toBeInstanceOf(BlogError)
    await expect(publishRevision("Bad Slug", fixtureRevision())).rejects.toBeInstanceOf(BlogError)
    expect(await history(slug)).toEqual([])
})

test("another post's revision cannot be put on a post", async () => {
    const [a, b] = [newSlug(), newSlug()]
    await publishRevision(a, fixtureRevision())
    const other = await publishRevision(b, fixtureRevision())
    await expect(rollback(a, other)).rejects.toThrow(`${a} has no revision ${other}`)
})

test("a stored post the app cannot read is left out; the others still show", async () => {
    const [bad, good] = [newSlug(), newSlug()]
    const revision = await publishRevision(bad, fixtureRevision())
    await publishRevision(good, fixtureRevision())
    const { revision_id } = await db.insertInto("blog_revisions").values({ slug: bad, content: { version: 2 } }).returning("revision_id").executeTakeFirstOrThrow()
    await db.updateTable("blog_posts").set({ published_revision: revision_id }).where("slug", "=", bad).execute()
    expect(revision_id).toBeGreaterThan(revision)
    expect(await live(bad)).toBeUndefined()
    expect(await live(good)).toBeDefined()
})

const post = (slug: string) => ({ slug, revision_id: 1, content: fixtureRevision() }) as PublishedPost

test("the source reloads once a minute and serves its copy while the database fails or hangs", async () => {
    let clock = 0
    let calls = 0
    let next: () => Promise<PublishedPost[]> = async () => [post("a")]
    const source = createPostSource({ load: () => (calls++, next()), now: () => clock, timeoutMs: 5 })
    expect((await source.get()).map((p) => p.slug)).toEqual(["a"])
    next = async () => [post("b")]
    clock = BLOG_RELOAD_MS - 1
    expect((await source.get())[0]!.slug).toBe("a")
    expect(calls).toBe(1)
    clock = BLOG_RELOAD_MS
    expect((await source.get())[0]!.slug).toBe("b")
    next = async () => Promise.reject(new Error("down"))
    clock = 2 * BLOG_RELOAD_MS
    expect((await source.get())[0]!.slug).toBe("b")
    next = () => new Promise(() => {})
    clock = 3 * BLOG_RELOAD_MS
    expect((await source.get())[0]!.slug).toBe("b")
    next = async () => [post("c")]
    clock = 4 * BLOG_RELOAD_MS
    expect((await source.get())[0]!.slug).toBe("c")
})

test("with no copy yet, a failure is passed on and the next request tries again", async () => {
    let fail = true
    const source = createPostSource({ load: async () => (fail ? Promise.reject(new Error("down")) : [post("a")]) })
    await expect(source.get()).rejects.toThrow("down")
    fail = false
    expect((await source.get())[0]!.slug).toBe("a")
})
