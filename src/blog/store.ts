// The blog's tables, and the web app's copy of the published posts.
import { db } from "../../db"
import { reportError } from "../discord"
import { BLOG_LOAD_TIMEOUT_MS, BLOG_RELOAD_MS } from "../limits"
import { BlogError, parseRevision, slug as slugSchema, type Revision } from "./schema"

export type PublishedPost = { slug: string; revision_id: number; content: Revision }

/** Adds a revision of the post (new or existing) and puts it on the site. Throws BlogError for a post that is not valid. */
export async function publishRevision(slug: string, content: unknown): Promise<number> {
    if (!slugSchema.safeParse(slug).success) throw new BlogError([`"${slug}" is not a slug: lowercase letters, digits and single dashes`])
    const revision = parseRevision(content)
    return db.transaction().execute(async (trx) => {
        await trx.insertInto("blog_posts").values({ slug, published_revision: null }).onConflict((oc) => oc.column("slug").doNothing()).execute()
        const { revision_id } = await trx.insertInto("blog_revisions").values({ slug, content: revision }).returning("revision_id").executeTakeFirstOrThrow()
        await trx.updateTable("blog_posts").set({ published_revision: revision_id }).where("slug", "=", slug).execute()
        return revision_id
    })
}

/** Takes the post off the site (its revisions stay). False if it was not on it. */
export async function unpublish(slug: string): Promise<boolean> {
    const res = await db.updateTable("blog_posts").set({ published_revision: null }).where("slug", "=", slug).where("published_revision", "is not", null).executeTakeFirst()
    return res.numUpdatedRows > 0n
}

/** Puts an earlier revision of the post back on the site. */
export async function rollback(slug: string, revision_id: number): Promise<void> {
    const found = await db.selectFrom("blog_revisions").select("content").where("slug", "=", slug).where("revision_id", "=", revision_id).executeTakeFirst()
    if (!found) throw new BlogError([`${slug} has no revision ${revision_id}`])
    parseRevision(found.content) // one the app can no longer show stays off
    await db.updateTable("blog_posts").set({ published_revision: revision_id }).where("slug", "=", slug).execute()
}

/** The post's revisions, newest first. */
export async function history(slug: string): Promise<{ revision_id: number; created_at: Date; live: boolean }[]> {
    const rows = await db
        .selectFrom("blog_revisions as r")
        .innerJoin("blog_posts as p", "p.slug", "r.slug")
        .select(["r.revision_id", "r.created_at", "p.published_revision"])
        .where("r.slug", "=", slug)
        .orderBy("r.revision_id", "desc")
        .execute()
    return rows.map((r) => ({ revision_id: r.revision_id, created_at: r.created_at, live: r.revision_id === r.published_revision }))
}

const published = () =>
    db
        .selectFrom("blog_posts as p")
        .innerJoin("blog_revisions as r", "r.revision_id", "p.published_revision")
        .select(["p.slug", "r.revision_id", "r.content"])

/** The content that is on the site, or undefined. */
export const liveContent = async (slug: string): Promise<unknown> => (await published().where("p.slug", "=", slug).executeTakeFirst())?.content

/** The posts on the site. One this version of the app cannot read is left out, with an alert. */
export async function loadPublished(): Promise<PublishedPost[]> {
    return (await published().execute()).flatMap((row) => {
        try {
            return [{ slug: row.slug, revision_id: row.revision_id, content: parseRevision(row.content) }]
        } catch (e) {
            reportError(`blog post ${row.slug}`, e)
            return []
        }
    })
}

/**
 * The published posts, held in memory and reloaded at most every BLOG_RELOAD_MS. When the database fails or is slow, the
 * last copy is served; get() only throws while there is no copy at all.
 */
export function createPostSource({ load = loadPublished, now = Date.now, timeoutMs = BLOG_LOAD_TIMEOUT_MS } = {}) {
    let posts: PublishedPost[] | undefined
    let checked = -Infinity
    let pending: Promise<PublishedPost[]> | undefined
    const reload = () => {
        const run: Promise<PublishedPost[]> = (pending ??= load()
            .then((loaded) => {
                checked = now()
                return (posts = loaded)
            })
            .finally(() => {
                if (pending === run) pending = undefined
            }))
        return run
    }
    return {
        reload,
        async get(): Promise<PublishedPost[]> {
            if (posts && now() - checked < BLOG_RELOAD_MS) return posts
            const fresh = reload()
            if (!posts) return fresh
            let timer: ReturnType<typeof setTimeout> | undefined
            try {
                return await Promise.race([fresh, new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new Error("the blog reload timed out")), timeoutMs)))])
            } catch (e) {
                reportError("blog reload", e)
                checked = now()
                if (pending === fresh) pending = undefined // a query that never answers must not block the next try
                return posts
            } finally {
                clearTimeout(timer)
            }
        },
    }
}
export type PostSource = ReturnType<typeof createPostSource>

/** The web app's copy. */
export const blogPosts = createPostSource()
