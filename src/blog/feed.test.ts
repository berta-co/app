// The blog's RSS feeds: /<lang>/blog/feed.xml.
import { afterAll, expect, setDefaultTimeout, test } from "bun:test"
import app from "../app"
import { LANGS } from "../i18n/langs"
import { rssXml } from "./feed"
import { fixtureRevision } from "./fixture"
import { removePosts, seedPost } from "./test-posts"

setDefaultTimeout(60_000)
afterAll(removePosts)

const item = (xml: string, slug: string) => xml.split("<item>").find((part) => part.includes(`/blog/${slug}<`))

test("each language has a feed of the published posts, newest first, in that language", async () => {
    const older = await seedPost("Older", fixtureRevision({ title: "Older", date: "2025-01-01" }))
    const newer = await seedPost("Newer")
    for (const lang of LANGS) {
        const res = await app.request(`/${lang}/blog/feed.xml`)
        expect(res.status).toBe(200)
        expect(res.headers.get("content-type")).toBe("application/rss+xml; charset=UTF-8")
        expect(res.headers.get("cache-control")).toBe("public, max-age=300")
        const xml = await res.text()
        expect(xml).toStartWith('<?xml version="1.0" encoding="UTF-8"?>\n<rss version="2.0"')
        expect(xml).toContain(`<language>${lang}</language>`)
        expect(xml).toContain(`<link>https://berta.co/${lang}/blog</link>`)
        expect(xml).toContain(`<atom:link href="https://berta.co/${lang}/blog/feed.xml" rel="self" type="application/rss+xml"/>`)
        expect(xml.indexOf(`/blog/${newer}<`)).toBeLessThan(xml.indexOf(`/blog/${older}<`))
        expect(item(xml, older)).toContain(`<title>Older ${lang}</title><link>https://berta.co/${lang}/blog/${older}</link><guid isPermaLink="true">https://berta.co/${lang}/blog/${older}</guid><pubDate>Wed, 01 Jan 2025 00:00:00 GMT</pubDate><description>About Older ${lang}</description>`)
    }
})

test("text is escaped and characters XML cannot hold are dropped", () => {
    const content = fixtureRevision({ title: 'A <b> & "c" ]]>\u0001 😀\ud800' })
    const xml = rssXml([{ slug: "x", revision_id: 1, content }], "en")
    expect(xml).toContain("<title>A &lt;b&gt; &amp; &quot;c&quot; ]]&gt; 😀 en</title>")
})

test("the feed changes when a post is updated, and an empty blog is a valid feed", () => {
    const content = { ...fixtureRevision(), updated: "2026-03-04" }
    expect(rssXml([{ slug: "x", revision_id: 1, content }], "en")).toContain("<lastBuildDate>Wed, 04 Mar 2026 00:00:00 GMT</lastBuildDate>")
    const empty = rssXml([], "he")
    expect(empty).toContain("<channel>")
    for (const part of ["<item>", "<lastBuildDate>"]) expect(empty).not.toContain(part)
})

test("the blog's pages announce their language's feed, and the list links to it", async () => {
    const slug = await seedPost("Announced")
    const link = '<link rel="alternate" type="application/rss+xml"'
    for (const path of ["/he/blog", `/he/blog/${slug}`]) expect(await (await app.request(path)).text()).toContain(`${link} title="בלוג — berta.co" href="/he/blog/feed.xml"`)
    expect(await (await app.request("/he/blog")).text()).toContain('<a class="blog-feed" href="/he/blog/feed.xml">')
    expect(await (await app.request("/he/about")).text()).not.toContain(link)
})

test("the feed without a language goes to the visitor's", async () => {
    const res = await app.request("/blog/feed.xml", { headers: { "accept-language": "es" } })
    expect([res.status, res.headers.get("location")]).toEqual([302, "/es/blog/feed.xml"])
})
