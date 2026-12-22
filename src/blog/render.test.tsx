import { expect, test } from "bun:test"
import { Hono } from "hono"
import { FREE_CREDITS } from "../limits"
import type { LangEnv } from "../pages"
import { fixtureRevision } from "./fixture"
import { blogPages } from "./pages"
import { Blocks } from "./render"
import type { Block } from "./schema"

const draw = (...blocks: Block[]) => String(<Blocks blocks={blocks} walkthroughs={fixtureRevision().walkthroughs} lang="he" mediaBase="/m/" />)

test("text blocks", () => {
    expect(draw({ type: "heading", level: 2, text: "A" }, { type: "heading", level: 3, text: "B" })).toBe("<h2>A</h2><h3>B</h3>")
    expect(draw({ type: "paragraph", text: [{ var: "free_credits" }, " <img src=x>"] })).toBe(`<p>${FREE_CREDITS} &lt;img src=x&gt;</p>`)
    expect(draw({ type: "list", items: ["a"] }, { type: "list", ordered: true, items: ["b"] })).toBe("<ul><li>a</li></ul><ol><li>b</li></ol>")
    expect(draw({ type: "prompt", text: [{ ltr: "@berta" }, " hi"] })).toBe('<blockquote class="prompt"><bdi dir="ltr">@berta</bdi> hi</blockquote>')
    expect(draw({ type: "button", href: "/he/dash", text: "Go" })).toBe('<p><a class="button" href="/he/dash">Go</a></p>')
    expect(draw({ type: "table", head: ["h1", "h2"], rows: [["name", "cell"]] })).toBe(
        '<div class="table-scroll"><table><thead><tr><th scope="col">h1</th><th scope="col">h2</th></tr></thead><tbody><tr><th scope="row">name</th><td>cell</td></tr></tbody></table></div>',
    )
})

test("pictures and walkthroughs come from the media base, in the page's language", () => {
    expect(draw({ type: "image", src: "CCCCCCCCCCCCCCCC.png", width: 3, height: 2, alt: '"a"' })).toContain('<img src="/m/CCCCCCCCCCCCCCCC.png" width="3" height="2" alt="&quot;a&quot;"')
    const shot = draw({ type: "shot", walkthrough: "tour", step: "first" })
    expect(shot).toContain('src="/m/BBBBBBBBBBBBBBBB.avif"')
    expect(shot).toContain('alt="First he"')
    expect(shot).not.toContain("ss-arrow")
    const show = draw({ type: "slideshow", walkthrough: "tour" })
    for (const part of ["ss-arrow", 'aria-label="Tour he"', "Click <b>here</b>"]) expect(show).toContain(part)
})

test("an animation block is the app's own mock-up, in the page's language", () => {
    const html = draw({ type: "animation", name: "pair-code" })
    expect(html).toContain('<figure class="an">')
    expect(html).toContain("מבקשים קוד צימוד")
})

test("a command alone in its paragraph is a code box with a copy button; code in a sentence stays inline", () => {
    const command = "claude mcp add --transport http berta https://berta.co/mcp"
    const box = draw({ type: "paragraph", text: [{ code: command }] })
    expect(box).toStartWith(`<div class="snippet"><code>${command}</code><button type="button"`)
    expect(box).toContain('data-done="הועתק ✓"')
    // Marks inside the code are dropped from what is copied.
    expect(draw({ type: "paragraph", text: [{ code: [{ ltr: "a <b>" }] }] })).toContain("<code>a &lt;b&gt;</code>")
    expect(draw({ type: "paragraph", text: ["Type ", { code: "/mcp" }] })).toBe("<p>Type <code>/mcp</code></p>")
    expect(draw({ type: "list", items: [[{ code: "/mcp" }]] })).toBe("<ul><li><code>/mcp</code></li></ul>")
})

test("a post's page loads the copy buttons' script", async () => {
    const app = new Hono<LangEnv>()
    app.use("*", async (c, next) => {
        c.set("lang", "en")
        await next()
    })
    app.route("/", blogPages({ get: async () => [{ slug: "post", revision_id: 1, content: fixtureRevision() }] }))
    expect(await (await app.request("/blog/post")).text()).toContain('src="/copy.js?v=')
})

test("a post without a language is left out of that language's blog, and its address there leads to the English one", async () => {
    const full = fixtureRevision({ title: "Full" })
    const partial = fixtureRevision({ title: "Partial" })
    delete partial.text.he
    const posts = [{ slug: "full", revision_id: 1, content: full }, { slug: "partial", revision_id: 2, content: partial }]
    const page = async (lang: "en" | "he", path: string) => {
        const app = new Hono<LangEnv>()
        app.use("*", async (c, next) => {
            c.set("lang", lang)
            await next()
        })
        app.route("/", blogPages({ get: async () => posts }))
        return app.request(path)
    }

    for (const path of ["/blog", "/blog/feed.xml", "/blog/full"]) {
        expect(await (await page("he", path)).text()).not.toContain("partial")
        expect(await (await page("en", path)).text()).toContain("partial")
    }
    const moved = await page("he", "/blog/partial")
    expect(moved.status).toBe(302)
    expect(moved.headers.get("location")).toBe("/en/blog/partial")
    const english = await (await page("en", "/blog/partial")).text()
    expect(english).toContain('hreflang="es"')
    expect(english).not.toContain('hreflang="he" href=')
})
