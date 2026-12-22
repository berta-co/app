// What search engines get: robots.txt, the sitemap, canonical and language links, descriptions, and what stays out.
import { afterAll, expect, setDefaultTimeout, test } from "bun:test"
import app from "./app"
import { PACKS } from "./billing"
import { fixtureRevision } from "./blog/fixture"
import { blogPosts, unpublish } from "./blog/store"
import { removePosts, seedPost } from "./blog/test-posts"
import { cookieFor, makeUser } from "./test-util"

setDefaultTimeout(60_000)

const SITE = "https://berta.co"
const POSTS = [await seedPost("One"), await seedPost("Two")]
afterAll(removePosts)
const PATHS = ["", "/about", "/guide", "/pricing", "/privacy", "/terms", "/feedback", "/blog", ...POSTS.map((slug) => `/blog/${slug}`)]
/** Written in English only, whatever the page's language. */
const ENGLISH = ["/privacy", "/terms"]
const title = (page: string) => /<title>([^<]*)<\/title>/.exec(page)?.[1]
const meta = (page: string, name: string) => new RegExp(`<meta (?:name|property)="${name}" content="([^"]*)"`).exec(page)?.[1]
const get = async (path: string, init: RequestInit = {}) => await app.request(path, init)
const html = async (path: string) => await (await get(path)).text()
const canonical = (page: string) => /<link rel="canonical" href="([^"]*)"/.exec(page)?.[1]
const alternates = (page: string) => Object.fromEntries([...page.matchAll(/<link rel="alternate" hreflang="([^"]*)" href="([^"]*)"/g)].map((m) => [m[1]!, m[2]!]))
const description = (page: string) => /<meta name="description" content="([^"]*)"/.exec(page)?.[1]

test("robots.txt allows crawling and names the sitemap", async () => {
    const res = await get("/robots.txt")
    expect(res.status).toBe(200)
    expect(res.headers.get("content-type")).toStartWith("text/plain")
    expect(await res.text()).toBe(`User-agent: *\nAllow: /\n\nSitemap: ${SITE}/sitemap.xml\n`)
})

test("the sitemap lists every public page in every language, with its alternates", async () => {
    const res = await get("/sitemap.xml")
    expect(res.status).toBe(200)
    expect(res.headers.get("content-type")).toStartWith("application/xml")
    const xml = await res.text()
    const locs = [...xml.matchAll(/<loc>([^<]*)<\/loc>/g)].map((m) => m[1]!)
    const expected = ["en", "he", "es", "pt"].flatMap((l) => PATHS.filter((p) => l === "en" || !ENGLISH.includes(p)).map((p) => `${SITE}/${l}${p}`))
    expect(locs.sort()).toEqual(expected.sort())
    const pricing = xml.split("<url>").find((u) => u.includes(`<loc>${SITE}/he/pricing</loc>`))!
    expect(pricing).toContain(`hreflang="en" href="${SITE}/en/pricing"`)
    expect(pricing).toContain(`hreflang="he" href="${SITE}/he/pricing"`)
    expect(pricing).toContain(`hreflang="x-default" href="${SITE}/en/pricing"`)
})

test("every public page names itself as canonical, whatever the query string, and links its languages", async () => {
    for (const lang of ["en", "he", "es", "pt"])
        for (const path of PATHS.filter((p) => !ENGLISH.includes(p))) {
            const page = await html(`/${lang}${path}?utm_source=a`)
            expect(canonical(page)).toBe(`${SITE}/${lang}${path}`)
            expect(alternates(page)).toEqual({ en: `${SITE}/en${path}`, he: `${SITE}/he${path}`, es: `${SITE}/es${path}`, pt: `${SITE}/pt${path}`, "x-default": `${SITE}/en${path}` })
        }
})

test("every public page has its own description", async () => {
    for (const lang of ["en", "he", "es", "pt"]) {
        const all = await Promise.all(PATHS.map(async (path) => description(await html(`/${lang}${path}`))))
        expect(all.every(Boolean)).toBe(true)
        expect(new Set(all).size).toBe(PATHS.length)
    }
})

test("a page without a language redirects for HEAD too, and says what the redirect depends on", async () => {
    for (const method of ["GET", "HEAD"]) {
        const res = await get("/pricing", { method, headers: { "accept-language": "he" } })
        expect(res.status).toBe(302)
        expect(res.headers.get("location")).toBe("/he/pricing")
        expect(res.headers.get("vary")).toBe("Accept-Language, Cookie")
    }
})

test("the dashboard is kept out of search results, logged out and in", async () => {
    const u = await makeUser()
    for (const headers of [{}, { cookie: cookieFor(u.user_id) }] as Record<string, string>[]) {
        const res = await get("/en/dash", { headers })
        expect(res.headers.get("x-robots-tag")).toBe("noindex")
        expect(canonical(await res.text())).toBeUndefined()
    }
})

test("a page that is not for search results claims no canonical URL", async () => {
    const page = await html("/stop/abc")
    expect(canonical(page)).toBeUndefined()
    expect(alternates(page)).toEqual({})
})

test("the pricing page's start button stays on the site", async () => {
    for (const lang of ["en", "he", "es", "pt"]) {
        const page = await html(`/${lang}/pricing`)
        expect(page).not.toContain('href="/login"')
        expect(page).toContain(`<a class="button google" href="/${lang}/dash">`)
    }
})

test("a page that exists only in English has that one address for search results", async () => {
    const xml = await html("/sitemap.xml")
    for (const path of ENGLISH) {
        for (const lang of ["en", "he", "es", "pt"]) {
            const page = await html(`/${lang}${path}`)
            expect(canonical(page)).toBe(`${SITE}/en${path}`)
            expect(meta(page, "og:url")).toBe(`${SITE}/en${path}`)
            expect(alternates(page)).toEqual({})
        }
        expect(xml).toContain(`<url><loc>${SITE}/en${path}</loc></url>`)
    }
})

test("the sitemap dates the posts and the blog by their last change, and nothing else", async () => {
    const old = await seedPost("Dated", { ...fixtureRevision({ title: "Dated", date: "2020-01-02" }), updated: "2020-03-04" })
    const newest = await seedPost("Newest", fixtureRevision({ title: "Newest", date: "2999-01-02" }))
    await blogPosts.reload()
    const xml = await html("/sitemap.xml")
    const entry = (path: string) => xml.split("<url>").find((u) => u.includes(`<loc>${SITE}${path}</loc>`))!
    expect(entry(`/es/blog/${old}`)).toContain("<lastmod>2020-03-04</lastmod>")
    expect(entry(`/en/blog/${newest}`)).toContain("<lastmod>2999-01-02</lastmod>")
    expect(entry("/he/blog")).toContain("<lastmod>2999-01-02</lastmod>")
    expect(entry("/en/pricing")).not.toContain("<lastmod>")
    await unpublish(newest)
    await unpublish(old)
    await blogPosts.reload()
})

test("a published post reaches the sitemap's caches as soon as it reaches the blog's", async () => {
    const cache = async (path: string) => (await get(path)).headers.get("cache-control")
    expect(await cache("/sitemap.xml")).toBe((await cache("/en/blog"))!)
})

test("a page address with a trailing slash goes to the one without it", async () => {
    for (const [from, to] of [["/en/", "/en"], ["/he/guide/", "/he/guide"], ["/about/", "/about"], ["/es/blog/some-post/?utm_source=a", "/es/blog/some-post?utm_source=a"], ["/en/pricing//", "/en/pricing"]]) {
        const res = await get(from!)
        expect([from, res.status, res.headers.get("location")]).toEqual([from!, 301, to!])
    }
    for (const path of ["/fr/", "//evil.example/", "/en/nope/", "/api/contacts/"]) expect((await get(path)).status).not.toBe(301)
})

test("an unknown page a browser opens is a page in its language that stays out of search results", async () => {
    for (const [path, lang, heading] of [["/he/nope", "he", "העמוד לא נמצא"], ["/es/blog/nope", "es", "No encontramos esta página"], ["/pt/nope", "pt", "Página não encontrada"], ["/nope", "en", "Page not found"]]) {
        const res = await get(path!, { headers: { accept: "text/html,*/*" } })
        expect(res.status).toBe(404)
        expect(res.headers.get("x-robots-tag")).toBe("noindex")
        const page = await res.text()
        expect(page).toContain(`<html lang="${lang}"`)
        expect(page).toContain(`<h1>${heading}</h1>`)
        expect(page).toContain(`href="/${lang}/guide"`)
        expect(canonical(page)).toBeUndefined()
    }
    const plain = await get("/nope")
    expect([plain.status, await plain.text()]).toEqual([404, "404 Not Found"])
})

test("the guide, pricing and about pages have search titles that name WhatsApp", async () => {
    const WHATSAPP = { en: "WhatsApp", he: "וואטסאפ", es: "WhatsApp" }
    for (const [lang, word] of Object.entries(WHATSAPP))
        for (const path of ["/guide", "/pricing", "/about"]) {
            const page = await html(`/${lang}${path}`)
            expect(title(page)).toContain(word)
            expect(title(page)).toEndWith("— berta.co")
            expect([...title(page)!].length).toBeLessThanOrEqual(65)
            expect(meta(page, "og:title")).toBe(title(page)!)
        }
    expect(await html("/en/pricing")).toContain("<h1>Pricing</h1>")
})

test("shared links show a large picture in the page's language", async () => {
    for (const lang of ["en", "he", "es", "pt"]) {
        const page = await html(`/${lang}/about`)
        const image = meta(page, "og:image")!
        expect(image).toMatch(new RegExp(`^${SITE}/og/${lang}\\.png\\?v=`))
        expect([meta(page, "og:image:width"), meta(page, "og:image:height"), meta(page, "twitter:card")]).toEqual(["1200", "630", "summary_large_image"])
        const res = await get(image.slice(SITE.length))
        expect(res.status).toBe(200)
        const bytes = await res.arrayBuffer()
        expect([new DataView(bytes).getUint32(16), new DataView(bytes).getUint32(20)]).toEqual([1200, 630])
        expect(bytes.byteLength).toBeLessThan(300_000)
    }
})

test("the home page says what the service does and links further", async () => {
    const post = "best-ways-to-schedule-whatsapp-messages"
    expect(await Bun.file(`${import.meta.dir}/../blog/${post}/post.json`).exists()).toBe(true)
    for (const lang of ["en", "he", "es", "pt"]) {
        const page = await html(`/${lang}`)
        const main = page.slice(page.indexOf("<main"), page.indexOf("</main>"))
        expect(main.match(/<h2/g)).toHaveLength(6)
        for (const href of [`/${lang}/guide`, `/${lang}/pricing`, `/${lang}/blog/${post}`]) expect(main).toContain(`href="${href}"`)
        expect(await html(`/${lang}/guide`)).toContain(`href="/${lang}/blog/${post}"`)
    }
})

test("each home page names the site and the organization for search engines, and no other page does", async () => {
    const data = (page: string) => [...page.matchAll(/<script type="application\/ld\+json">(.*?)<\/script>/g)].map((m) => JSON.parse(m[1]!))
    for (const lang of ["en", "he", "es", "pt"]) {
        const [home, ...more] = data(await html(`/${lang}`))
        expect(more).toEqual([])
        const [site, organization] = home["@graph"]
        expect(site).toEqual({ "@type": "WebSite", name: "berta.co", alternateName: "Berta", url: `${SITE}/` })
        expect(organization).toEqual({
            "@type": "Organization",
            name: "berta.co",
            alternateName: "Berta",
            url: `${SITE}/`,
            logo: `${SITE}/logo.png`,
            sameAs: ["https://www.facebook.com/1429672390234115", "https://www.linkedin.com/company/berta-co/", "https://www.youtube.com/@berta-co"],
        })
        expect(data(await html(`/${lang}/about`))).toEqual([])
    }
})

test("the pricing page describes the credit packs as offers, with the prices of its table", async () => {
    for (const lang of ["en", "he", "es", "pt"]) {
        const page = await html(`/${lang}/pricing`)
        const data = JSON.parse(page.match(/<script type="application\/ld\+json">([^<]*)<\/script>/)![1]!)
        expect(data["@type"]).toBe("SoftwareApplication")
        expect(data.offers.map((o: { price: number }) => o.price)).toEqual(PACKS.map((p) => p.priceUsd))
        for (const p of PACKS) expect(page).toContain(`<td>$${p.priceUsd}</td>`)
    }
})

test("llms.txt is served and lists only English page addresses that exist", async () => {
    const res = await get("/llms.txt")
    expect(res.status).toBe(200)
    for (const [, path] of (await res.text()).matchAll(/\]\(https:\/\/berta\.co(\/[^)]*)\)/g)) expect((await get(path!)).status).toBe(200)
})

test("the sitemap lists a post only in the languages it has", async () => {
    const content = fixtureRevision({ title: "Partial" })
    delete content.text.he
    const slug = await seedPost("Partial", content)
    const xml = await html("/sitemap.xml")
    expect(xml).toContain(`/es/blog/${slug}<`)
    expect(xml).not.toContain(`/he/blog/${slug}`)
})
