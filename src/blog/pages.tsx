// The blog: /<lang>/blog, /<lang>/blog/<slug> and /<lang>/blog/feed.xml, drawn from the published posts (src/blog/store.ts).
import { Hono, type Context } from "hono"
import { raw } from "hono/html"
import type { Child } from "hono/jsx"
import { Rss } from "lucide"
import { asset } from "../assets"
import type { Lang } from "../i18n"
import { Icon } from "../icons"
import { langs } from "../i18n/langs"
import { Layout } from "../layout"
import { BLOG_MORE_POSTS, BLOG_PAGE_MAX_AGE_S } from "../limits"
import { SITE_ORIGIN } from "../origin"
import type { LangEnv } from "../pages"
import { FEED_PATH, pageUrl } from "../seo"
import { rssXml } from "./feed"
import { BLOG_MEDIA_BASE, Blocks } from "./render"
import { languagesOf } from "./schema"
import type { PostSource, PublishedPost } from "./store"

/** The article's data for search engines. "<" is escaped, so no text can end the script element it is put in. */
export const jsonLd = ({ slug, content }: PublishedPost, lang: Lang, mediaBase = BLOG_MEDIA_BASE): string =>
    JSON.stringify({
        "@context": "https://schema.org",
        "@type": "BlogPosting",
        headline: content.text[lang]!.title,
        description: content.text[lang]!.description,
        datePublished: content.date,
        dateModified: content.updated,
        inLanguage: lang,
        image: mediaBase + content.image,
        mainEntityOfPage: pageUrl(`/blog/${slug}`, lang),
        author: { "@type": "Organization", name: "berta.co", url: SITE_ORIGIN },
        publisher: { "@type": "Organization", name: "berta.co", logo: { "@type": "ImageObject", url: `${SITE_ORIGIN}/logo.png` } },
    }).replaceAll("<", "\\u003c")

const PostDate = ({ date, lang }: { date: string; lang: Lang }) => (
    <time class="muted small" dateTime={date}>
        {new Intl.DateTimeFormat(langs[lang].locale, { dateStyle: "long", timeZone: "UTC" }).format(new Date(date))}
    </time>
)

/** What changes when a post is published is kept only briefly. */
const CACHE = `public, max-age=${BLOG_PAGE_MAX_AGE_S}`
const page = (c: Context<LangEnv>, content: Child) => {
    c.header("Cache-Control", CACHE)
    return c.html(String(content))
}

const newestFirst = (posts: PublishedPost[], lang: Lang) => posts.filter((p) => p.content.text[lang]).sort((a, b) => b.content.date.localeCompare(a.content.date) || a.slug.localeCompare(b.slug))

export function blogPages(source: Pick<PostSource, "get">, mediaBase = BLOG_MEDIA_BASE) {
    const app = new Hono<LangEnv>()

    app.get("/blog", async (c) => {
        const lang = c.get("lang")
        const t = langs[lang].pages.blog
        const newest = newestFirst(await source.get(), lang)
        return page(
            c,
            <Layout title={langs[lang].pageTitle(t.searchTitle)} description={t.description} path="/blog" lang={lang} feed>
                <main class="doc">
                    <article>
                        <h1>{t.title}</h1>
                        <p>
                            <a class="blog-feed" href={`/${lang}${FEED_PATH}`}>
                                <Icon icon={Rss} size={18} />
                                {t.feed}
                            </a>
                        </p>
                        {newest.map(({ slug, content }) => (
                            <section class="blog-entry">
                                {/* The title below is the link's name; the picture is only a bigger target. */}
                                <a href={`/${lang}/blog/${slug}`} tabIndex={-1} aria-hidden="true">
                                    <img src={mediaBase + content.image} alt="" width="1200" height="630" loading="lazy" decoding="async" />
                                </a>
                                <h2><a href={`/${lang}/blog/${slug}`}>{content.text[lang]!.title}</a></h2>
                                <PostDate date={content.date} lang={lang} />
                                <p>{content.text[lang]!.description}</p>
                            </section>
                        ))}
                    </article>
                </main>
            </Layout>,
        )
    })

    app.get(FEED_PATH, async (c) => c.body(rssXml(await source.get(), c.get("lang")), 200, { "content-type": "application/rss+xml; charset=UTF-8", "cache-control": CACHE }))

    app.get("/blog/:slug", async (c) => {
        const lang = c.get("lang")
        const posts = await source.get()
        const post = posts.find((p) => p.slug === c.req.param("slug"))
        if (!post) return c.notFound()
        // Not written in this language (the language menu and a visitor's language lead here): the English one.
        const text = post.content.text[lang]
        if (!text) return c.redirect(`/en/blog/${post.slug}`, 302)
        const more = newestFirst(posts.filter((p) => p !== post), lang).slice(0, BLOG_MORE_POSTS)
        const { title, description, blocks } = text
        return page(
            c,
            <Layout title={langs[lang].pageTitle(title)} description={description} path={`/blog/${post.slug}`} lang={lang} article={{ image: mediaBase + post.content.image }} languages={languagesOf(post.content)} styles={blocks.some((b) => b.type === "animation") ? ["/animation.css"] : []} feed>
                <main class="doc blog-post">
                    <article>
                        <h1>{title}</h1>
                        <PostDate date={post.content.date} lang={lang} />
                        <Blocks blocks={blocks} walkthroughs={post.content.walkthroughs} lang={lang} mediaBase={mediaBase} />
                        {more.length > 0 && (
                            <nav class="more-posts">
                                <h2>{langs[lang].pages.blog.more}</h2>
                                <ul>
                                    {more.map(({ slug, content }) => (
                                        <li><a href={`/${lang}/blog/${slug}`}>{content.text[lang]!.title}</a></li>
                                    ))}
                                </ul>
                            </nav>
                        )}
                    </article>
                </main>
                <script type="application/ld+json">{raw(jsonLd(post, lang, mediaBase))}</script>
                <script src={asset("/slideshow.js")} defer></script>
                <script src={asset("/copy.js")} defer></script>
                {blocks.some((b) => b.type === "animation") && <script src={asset("/animation.js")} defer></script>}
            </Layout>,
        )
    })
    return app
}
