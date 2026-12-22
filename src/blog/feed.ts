// The blog's RSS 2.0 feed, one per language: title, link, date and description of every published post.
import type { Lang } from "../i18n"
import { langs } from "../i18n/langs"
import { FEED_PATH, pageUrl } from "../seo"
import type { PublishedPost } from "./store"

const ENTITIES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }
/** Text as XML content; characters XML 1.0 cannot hold (control characters, half a surrogate pair) are dropped. */
const escape = (s: string) => s.replace(/(?![\t\n\r])[\p{Cc}\p{Cs}\uFFFE\uFFFF]/gu, "").replace(/[&<>"]/g, (c) => ENTITIES[c]!)

/** RSS's date format. A post's date is a day: its midnight, UTC. */
const rfc822 = (date: string) => new Date(date).toUTCString()

export function rssXml(posts: PublishedPost[], lang: Lang): string {
    const t = langs[lang].pages.blog
    const newest = posts.filter((p) => p.content.text[lang]).sort((a, b) => b.content.date.localeCompare(a.content.date) || a.slug.localeCompare(b.slug))
    const changed = newest.map((p) => p.content.updated ?? p.content.date).sort().at(-1)
    const items = newest.map(({ slug, content }) => {
        const url = pageUrl(`/blog/${slug}`, lang)
        const { title, description } = content.text[lang]!
        return `<item><title>${escape(title)}</title><link>${url}</link><guid isPermaLink="true">${url}</guid><pubDate>${rfc822(content.date)}</pubDate><description>${escape(description)}</description></item>`
    })
    return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
<channel>
<title>${escape(langs[lang].pageTitle(t.title))}</title>
<link>${pageUrl("/blog", lang)}</link>
<description>${escape(t.description)}</description>
<language>${lang}</language>
<atom:link href="${pageUrl(FEED_PATH, lang)}" rel="self" type="application/rss+xml"/>
${changed ? `<lastBuildDate>${rfc822(changed)}</lastBuildDate>\n` : ""}${items.join("\n")}
</channel>
</rss>
`
}
