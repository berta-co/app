// Publishes the blog (docs/blog-migration.md): posts are folders under blog/ (src/blog/folder.ts), edited and committed
// in git; the site reads the database. Everything but `check` and `preview` uses the LIVE database and bucket.
//   bun scripts/blog.ts check <slug>              is the folder a valid post?
//   bun scripts/blog.ts preview <slug>            the folder as a page on http://localhost:3030, nothing uploaded
//   bun scripts/blog.ts publish <slug>            check (all committed), upload the pictures, put it on the site
//   bun scripts/blog.ts unpublish <slug>          take it off the site
//   bun scripts/blog.ts pull <slug>               the live version written back to a folder (recovery)
//   bun scripts/blog.ts history <slug>
//   bun scripts/blog.ts rollback <slug> <revision>
import { Hono } from "hono"
import { basename, resolve } from "node:path"
import { serveAsset } from "../src/assets"
import { assertCommitted, publishFolder, pullPost, readFolder, type ReadPost } from "../src/blog/folder"
import { blogPages } from "../src/blog/pages"
import { BlogError } from "../src/blog/schema"
import { history, rollback, unpublish } from "../src/blog/store"
import { isLang } from "../src/i18n/langs"
import { space } from "../src/media"
import { SITE_ORIGIN } from "../src/origin"
import type { LangEnv } from "../src/pages"

const [command, slug, argument] = process.argv.slice(2)
const usage = "usage: bun scripts/blog.ts check|preview|publish|unpublish|pull|history|rollback <slug> [revision]"
if (!command || !slug) {
    console.error(usage)
    process.exit(1)
}
const root = resolve(import.meta.dir, "..")
const dir = resolve(root, "blog", slug)
const onSite = () => `on the site within a few minutes: ${SITE_ORIGIN}/en/blog/${slug}`

/** Serves the folder as it is on disk now, until stopped. */
async function preview() {
    process.chdir(root) // the static files are read from public/
    let post: ReadPost | undefined
    const source = {
        get: async () => {
            post = await readFolder(dir)
            return [{ slug: basename(dir), revision_id: 0, content: post.content }]
        },
    }
    const localized = new Hono<LangEnv>()
    localized.use("*", async (c, next) => {
        const lang = c.req.param("lang")
        if (!isLang(lang)) return c.notFound()
        c.set("lang", lang)
        await next()
    })
    localized.route("/", blogPages(source, "/blog-media/"))
    const app = new Hono()
    app.get("/blog-media/:name", (c) => {
        const body = post?.files.get(c.req.param("name"))
        return body ? c.body(new Uint8Array(body), 200, { "content-type": `image/${c.req.param("name").split(".")[1]!.replace("jpg", "jpeg")}` }) : c.notFound()
    })
    app.use("*", serveAsset)
    app.route("/:lang", localized)
    app.onError((e, c) => c.text(e.message, 500))
    await source.get()
    const server = Bun.serve({ hostname: "127.0.0.1", port: 3030, fetch: app.fetch })
    console.log(`${server.url}en/blog/${basename(dir)}  (reload after editing; Ctrl+C to stop)`)
}

try {
    if (command === "preview") await preview()
    else {
        if (command === "check") {
            const { files } = await readFolder(dir)
            console.log(`${slug}: ok (${files.size} pictures)`)
        } else if (command === "publish") {
            const { revision_id } = await publishFolder(dir, space, (p) => assertCommitted(p.sources))
            console.log(`${slug}: revision ${revision_id} published, ${onSite()}`)
        } else if (command === "unpublish") console.log((await unpublish(slug)) ? `${slug}: taken off the site` : `${slug} was not on the site`)
        else if (command === "pull") {
            await pullPost(slug, dir, space)
            console.log(`${slug}: written to ${dir}`)
        } else if (command === "history") {
            for (const r of await history(slug)) console.log(`${r.revision_id}  ${r.created_at.toISOString()}${r.live ? "  live" : ""}`)
        } else if (command === "rollback" && argument && Number.isInteger(Number(argument))) {
            await rollback(slug, Number(argument))
            console.log(`${slug}: revision ${argument} is back, ${onSite()}`)
        } else throw new BlogError([usage])
        process.exit(0)
    }
} catch (e) {
    console.error(e instanceof BlogError ? e.message : e)
    process.exit(1)
}
