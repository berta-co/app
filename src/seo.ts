// What crawlers fetch: robots.txt and the sitemap of the public pages.
import type { Lang } from "./i18n"
import { Hono } from "hono"
import { languagesOf } from "./blog/schema"
import { blogPosts } from "./blog/store"
import { LANGS } from "./i18n/langs"
import { BLOG_PAGE_MAX_AGE_S } from "./limits"
import { SITE_ORIGIN } from "./origin"

/** The pages meant for search results (without the language prefix). Each passes a `description` to `Layout`. */
const PUBLIC_PATHS = ["/", "/about", "/guide", "/pricing", "/privacy", "/terms", "/feedback"]

/** Pages written in English only: every language's copy names the English one as canonical, and only it is listed. */
const ENGLISH_ONLY = ["/privacy", "/terms"]
export const isEnglishOnly = (path: string): boolean => ENGLISH_ONLY.includes(path)

/** A page's absolute URL in one language, or without one (the address that redirects a visitor to their language). */
export const pageUrl = (path: string, lang?: string): string => {
    const prefix = lang ? `/${lang}` : ""
    return `${SITE_ORIGIN}${path === "/" ? prefix || "/" : `${prefix}${path}`}`
}

/** The blog's RSS feed (src/blog/feed.ts), without the language prefix. */
export const FEED_PATH = "/blog/feed.xml"

/**
 * The same page in every language, for `hreflang` links in pages and in the sitemap. `x-default` is the English page, not
 * the unprefixed address: that one redirects (302), and Google then indexed it as the canonical of the English page.
 */
export const alternates = (path: string, languages: readonly Lang[] = LANGS): [hreflang: string, url: string][] => [...languages.map((l): [string, string] => [l, pageUrl(path, l)]), ["x-default", pageUrl(path, "en")]]

/** A page of the sitemap: its path without the language prefix, and the day it last changed, if we know it. */
export type SitemapPage = { path: string; lastmod?: string; languages?: Lang[] }

const entry = (loc: string, extra: string) => `<url><loc>${loc}</loc>${extra}</url>`
const entries = ({ path, lastmod, languages = [...LANGS] }: SitemapPage): string[] => {
    const modified = lastmod ? `<lastmod>${lastmod}</lastmod>` : ""
    if (isEnglishOnly(path)) return [entry(pageUrl(path, "en"), modified)]
    const links = alternates(path, languages).map(([h, url]) => `<xhtml:link rel="alternate" hreflang="${h}" href="${url}"/>`).join("")
    return languages.map((l) => entry(pageUrl(path, l), modified + links))
}

export const sitemapXml = (pages: SitemapPage[]): string => `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">
${pages.flatMap(entries).join("\n")}
</urlset>
`
const postPaths = async () => (await blogPosts.get()).map((p) => `/blog/${p.slug}`)
const sitemapPages = async (): Promise<SitemapPage[]> => {
    const posts = (await blogPosts.get()).map((p) => ({ path: `/blog/${p.slug}`, lastmod: p.content.updated ?? p.content.date, languages: languagesOf(p.content) }))
    // The blog's list changes when a post does.
    const newest = posts.map((p) => p.lastmod).sort().at(-1)
    return [...PUBLIC_PATHS.map((path) => ({ path })), { path: "/blog", lastmod: newest }, ...posts]
}

/** Is this (the path without the language prefix; the home page is "" or "/") a page meant for search results? Never throws. */
export const isPublicPage = async (path: string): Promise<boolean> => {
    const page = path || "/"
    if (page === "/blog" || PUBLIC_PATHS.includes(page)) return true
    return page.startsWith("/blog/") && (await postPaths().catch((): string[] => [])).includes(page)
}

export const seo = new Hono()
const cached = { "cache-control": "public, max-age=3600" }
seo.get("/robots.txt", (c) => c.text(`User-agent: *\nAllow: /\n\nSitemap: ${SITE_ORIGIN}/sitemap.xml\n`, 200, cached))
// Cached (DigitalOcean's edge too) no longer than the blog's pages, so a new post is not missing from it for long.
const sitemapHeaders = { "cache-control": `public, max-age=${BLOG_PAGE_MAX_AGE_S}`, "content-type": "application/xml; charset=UTF-8" }
seo.get("/sitemap.xml", async (c) => c.body(sitemapXml(await sitemapPages()), 200, sitemapHeaders))
