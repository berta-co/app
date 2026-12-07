// Tests that need posts on the site: publishes fixtures for the app to serve, and takes them away again.
import { db } from "../../db"
import { fixtureRevision } from "./fixture"
import { blogPosts, publishRevision } from "./store"

const created: string[] = []

/** Publishes a post with a unique slug; the app serves it at once. */
export async function seedPost(title = "Post", content: unknown = fixtureRevision({ title })): Promise<string> {
    const slug = `test-${crypto.randomUUID()}`
    created.push(slug)
    await publishRevision(slug, content)
    await blogPosts.reload()
    return slug
}

export async function removePosts() {
    const slugs = created.splice(0)
    if (!slugs.length) return
    await db.updateTable("blog_posts").set({ published_revision: null }).where("slug", "in", slugs).execute()
    await db.deleteFrom("blog_posts").where("slug", "in", slugs).execute()
    await blogPosts.reload()
}
