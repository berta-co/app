// The blog's pages (src/blog/) and what the public pages link from their footer.
import { afterAll, expect, setDefaultTimeout, test } from "bun:test"
import app from "./app"
import { fixtureRevision } from "./blog/fixture"
import { BLOG_MEDIA_BASE } from "./blog/render"
import { blogPosts, publishRevision, unpublish } from "./blog/store"
import { removePosts, seedPost } from "./blog/test-posts"
import { LANGS } from "./i18n/langs"
import { Shot } from "./slideshow"
import { WALKTHROUGHS } from "./walkthroughs"

setDefaultTimeout(60_000)

const html = async (path: string) => await (await app.request(path)).text()

test("the footer links to the YouTube channel, LinkedIn and the Facebook page", async () => {
    for (const lang of ["en", "he", "es", "pt"]) {
        const page = await html(`/${lang}/about`)
        expect(page).toContain('href="https://www.youtube.com/@berta-co"')
        expect(page).toContain('aria-label="YouTube"')
        expect(page).toContain('href="https://www.linkedin.com/company/berta-co/"')
        expect(page).toContain('href="https://www.facebook.com/1429672390234115"')
        expect(page).toContain('aria-label="Facebook"')
    }
})

test("the social links are equal square logos under the brand, colored by the page", async () => {
    const footer = (await html("/en/about")).split("<footer>")[1]!
    const brand = footer.slice(footer.indexOf('class="foot-brand"'), footer.indexOf('class="foot-cols"'))
    const links = [...brand.matchAll(/<a [^>]*aria-label="(\w+)"[^>]*>(<svg [^>]*>)/g)]
    expect(links.map((m) => m[1])).toEqual(["Facebook", "LinkedIn", "YouTube"])
    for (const [, , svg] of links) {
        for (const attribute of ['viewBox="2 2 28 28"', 'width="22"', 'height="22"', 'fill="currentColor"', 'aria-hidden="true"']) {
            expect(svg).toContain(attribute)
        }
    }
})

test("the footer lists the blog under Company", async () => {
    const footer = (await html("/en/about")).split("<footer>")[1]!
    const column = (title: string) => footer.split(`<h2>${title}</h2>`)[1]!.split("</nav>")[0]!
    expect(column("Company")).toContain('href="/en/blog"')
    expect(column("Product")).not.toContain('href="/en/blog"')
})

afterAll(removePosts)

const HOSTILE = "A </script> <b>title"

test("the list shows published posts newest first, each with its social picture", async () => {
    const older = await seedPost("Older", fixtureRevision({ title: "Older", date: "2025-01-01" }))
    const newer = await seedPost("Newer")
    const list = await html("/he/blog")
    expect(list.indexOf(`href="/he/blog/${newer}"`)).toBeGreaterThan(-1)
    expect(list.indexOf(`href="/he/blog/${newer}"`)).toBeLessThan(list.indexOf(`href="/he/blog/${older}"`))
    for (const slug of [older, newer])
        expect(list).toMatch(new RegExp(`<a href="/he/blog/${slug}"[^>]*><img src="${BLOG_MEDIA_BASE}AAAAAAAAAAAAAAAA.png" alt="" width="1200" height="630"`))
})

test("a post shows its text in the page's language, as an article, kept briefly", async () => {
    const slug = await seedPost("Fixture")
    const res = await app.request(`/he/blog/${slug}`)
    expect(res.headers.get("cache-control")).toBe("public, max-age=300")
    const page = await res.text()
    expect(page).toContain('dir="rtl"')
    expect(page).toContain("Text of Fixture in he")
    expect(page.match(/<h1/g)).toHaveLength(1)
    expect(page).toContain(`<link rel="canonical" href="https://berta.co/he/blog/${slug}"`)
    expect(page).toContain(`hreflang="en" href="https://berta.co/en/blog/${slug}"`)
    expect(page).toContain('<meta property="og:type" content="article"')
    expect(page).toContain('<meta name="twitter:card" content="summary_large_image"')
    expect(page).toContain(`<meta property="og:image" content="${BLOG_MEDIA_BASE}AAAAAAAAAAAAAAAA.png"`)
    expect(page).toContain("/slideshow.js")
})

test("a new revision shows, and an unpublished post is gone from its page, the list and the sitemap", async () => {
    const slug = await seedPost("Before")
    await publishRevision(slug, { ...fixtureRevision({ title: "After" }), updated: "2026-02-03" })
    await blogPosts.reload()
    const page = await html(`/en/blog/${slug}`)
    expect(page).toContain("Text of After in en")
    expect(page).toContain('"dateModified":"2026-02-03"')
    await unpublish(slug)
    await blogPosts.reload()
    expect((await app.request(`/en/blog/${slug}`)).status).toBe(404)
    for (const path of ["/en/blog", "/sitemap.xml"]) expect(await html(path)).not.toContain(slug)
})

test("a post links to a few other posts, newest first, in its language", async () => {
    const dated = (title: string, date: string) => seedPost(title, fixtureRevision({ title, date }))
    const [first, second, third, fourth] = [await dated("First", "2998-01-01"), await dated("Second", "2997-01-01"), await dated("Third", "2996-01-01"), await dated("Fourth", "2995-01-01")]
    await blogPosts.reload()
    const more = async (slug: string) => {
        const page = await html(`/he/blog/${slug}`)
        const nav = page.slice(page.indexOf('<nav class="more-posts"'))
        return [...nav.slice(0, nav.indexOf("</nav>")).matchAll(/href="\/he\/blog\/([^"]+)"/g)].map((m) => m[1])
    }
    expect(await more(first)).toEqual([second, third, fourth])
    expect(await more(third)).toEqual([first, second, fourth])
    expect(await html(`/he/blog/${first}`)).toContain("Second")
    for (const slug of [first, second, third, fourth]) await unpublish(slug)
    await blogPosts.reload()
})

test("unknown slugs and languages are 404", async () => {
    for (const path of ["/en/blog/nope", "/en/blog/constructor", "/fr/blog"]) expect((await app.request(path)).status).toBe(404)
})

test("the article data is one valid script whatever the title says", async () => {
    const slug = await seedPost(HOSTILE)
    const page = await html(`/en/blog/${slug}`)
    const scripts = [...page.matchAll(/<script type="application\/ld\+json">(.*?)<\/script>/gs)]
    expect(scripts).toHaveLength(1)
    expect(JSON.parse(scripts[0]![1]!)).toMatchObject({
        "@type": "BlogPosting",
        headline: `${HOSTILE} en`,
        datePublished: "2026-01-02",
        inLanguage: "en",
        image: `${BLOG_MEDIA_BASE}AAAAAAAAAAAAAAAA.png`,
        mainEntityOfPage: `https://berta.co/en/blog/${slug}`,
        publisher: { "@type": "Organization", name: "berta.co" },
    })
    expect(page).not.toContain("<b>title")
})

test("/blog and a post's address without a language go to the visitor's", async () => {
    for (const path of ["/blog", "/blog/some-post"]) {
        const res = await app.request(path, { headers: { "accept-language": "he" } })
        expect([res.status, res.headers.get("location")]).toEqual([302, `/he${path}`])
    }
})

test("the footer links to the blog", async () => expect(await html("/he/about")).toContain('href="/he/blog"'))

test("the guide links to the ChatGPT post", async () => {
    for (const lang of LANGS) expect(await html(`/${lang}/guide`)).toContain(`href="/${lang}/blog/send-schedule-whatsapp-messages-chatgpt"`)
})

test("a single screenshot has its own replay button and no carousel controls", () => {
    const { data, base } = WALKTHROUGHS.en.chatgpt
    const slide = data.slides[0]!
    const out = String(<Shot slide={slide} base={base} />)
    expect(out).toContain("ss-slide ss-current")
    expect(out.match(/class="ss-replay"/g)).toHaveLength(1)
    expect(out).toContain(`src="/tutorial/chatgpt/${slide.image}"`)
    for (const c of ["ss-arrow", "ss-dot", "ss-caption"]) expect(out).not.toContain(c)
})
