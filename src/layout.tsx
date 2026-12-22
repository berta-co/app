import { asset } from "./assets";
import { raw } from "hono/html";
import type { Child } from "hono/jsx";
import { langs, LANGS } from "./i18n/langs";
import { Languages, LayoutDashboard } from "lucide";
import { Icon } from "./icons";
import { SocialIcon, SOCIALS } from "./social-icons";
import { REPO_URL } from "./github-stars";
import { SITE_ORIGIN } from "./origin";
import type { Lang } from "./i18n";
import { FEED_PATH, alternates, isEnglishOnly, pageUrl } from "./seo";

export const Layout = ({
    title,
    path = "/",
    lang = "en",
    app = false,
    description,
    article,
    feed = false,
    languages,
    styles = [],
    children,
}: {
    title: string;
    /** The page's path without the language prefix, e.g. "/pricing". */
    path?: string;
    lang?: Lang;
    /** App shell (dashboard): no footer or <main>; the page provides its own layout. */
    app?: boolean;
    /** Pass it on pages meant for search results (src/seo.ts), and only there: they also get a canonical URL and language links. */
    description?: string;
    /** A blog post: shared as an article, with its own 1200×630 picture (its address). */
    article?: { image: string };
    /** A blog page: it announces the language's RSS feed to feed readers. */
    feed?: boolean;
    /** The languages the page exists in, when not all of them. */
    languages?: Lang[];
    /** More stylesheets (public files), for pages that need them. */
    styles?: string[];
    children?: Child;
}) => {
    const t = langs[lang];
    const text = description ?? t.layout.description;
    const prefix = `/${lang}`;
    const englishOnly = isEnglishOnly(path);
    const url = pageUrl(path, englishOnly ? "en" : lang);
    const image = article ? article.image : `${SITE_ORIGIN}${asset(`/og/${lang}.png`)}`;
    return (
    <>
    {raw("<!DOCTYPE html>")}
    <html lang={lang} dir={t.dir}>
        <head>
            <meta charset="utf-8" />
            <meta name="viewport" content="width=device-width, initial-scale=1" />
            <title>{title}</title>
            <meta name="description" content={text} />
            <meta property="og:type" content={article ? "article" : "website"} />
            <meta property="og:site_name" content="berta.co" />
            <meta property="og:title" content={title} />
            <meta property="og:description" content={text} />
            <meta property="og:url" content={url} />
            {description && <link rel="canonical" href={url} />}
            {description && !englishOnly && alternates(path, languages).map(([hreflang, href]) => <link rel="alternate" hreflang={hreflang} href={href} />)}
            {feed && <link rel="alternate" type="application/rss+xml" title={t.pageTitle(t.pages.blog.title)} href={`${prefix}${FEED_PATH}`} />}
            <meta property="og:image" content={image} />
            <meta property="og:image:width" content="1200" />
            <meta property="og:image:height" content="630" />
            <meta name="twitter:card" content="summary_large_image" />
            <link rel="icon" href={asset("/logo.svg")} type="image/svg+xml" />
            <link rel="icon" href={asset("/logo-64.png")} type="image/png" sizes="64x64" />
            <link rel="apple-touch-icon" href={asset("/logo-256.png")} />
            <link rel="stylesheet" href={asset("/style.css")} />
            {styles.map((path) => <link rel="stylesheet" href={asset(path)} />)}
        </head>
        <body class={app ? "app" : undefined}>
            {app ? (
                children
            ) : (
                <>
                    <header class="site-menu">
                        <a class="menu-dash" href={`${prefix}/dash`}>
                            <Icon icon={LayoutDashboard} size={18} />
                            {t.layout.dashboard}
                        </a>
                        <details class="lang-menu">
                            <summary aria-label={t.layout.language} title={t.layout.language}>
                                <Icon icon={Languages} class="lang-icon" />
                                <span>{t.name}</span>
                            </summary>
                            <ul>
                                {LANGS.map((l) => (
                                    <li>
                                        <a href={`/${l}${path === "/" ? "" : path}`} hreflang={l} lang={l} dir={langs[l].dir} aria-current={l === lang ? "true" : undefined}>{langs[l].name}</a>
                                    </li>
                                ))}
                            </ul>
                        </details>
                    </header>
                    <script src={asset("/lang-menu.js")} defer></script>
                    {children}
                    <footer>
                        <div class="foot-brand">
                            <a class="brand" href={prefix}>
                                <img src={asset("/logo.svg")} alt="" width="36" height="36" />
                                berta.co
                            </a>
                            <div class="social-row">
                                <nav class="socials" aria-label={t.layout.social}>
                                    {SOCIALS.map((social) => (
                                        <a href={social.url} target="_blank" rel="noopener" aria-label={social.name} title={social.name}>
                                            <SocialIcon name={social.icon} />
                                        </a>
                                    ))}
                                </nav>
                                <a class="gh-badge" href={REPO_URL} target="_blank" rel="noopener">
                                    <span><SocialIcon name="github" />{t.layout.githubStars}</span>
                                    <b data-stars hidden></b>
                                </a>
                            </div>
                        </div>
                        <div class="foot-cols">
                            <nav>
                                <h2>{t.layout.product}</h2>
                                <a href={`${prefix}/pricing`}>{t.layout.pricing}</a>
                                <a href={`${prefix}/guide`}>{t.layout.guide}</a>
                                <a href={`${prefix}/feedback`}>{t.layout.feedback}</a>
                            </nav>
                            <nav>
                                <h2>{t.layout.company}</h2>
                                <a href={`${prefix}/about`}>{t.layout.about}</a>
                                <a href={`${prefix}/blog`}>{t.layout.blog}</a>
                            </nav>
                            <nav>
                                <h2>{t.layout.legal}</h2>
                                <a href={`${prefix}/privacy`}>{t.layout.privacy}</a>
                                <a href={`${prefix}/terms`}>{t.layout.terms}</a>
                            </nav>
                        </div>
                    </footer>
                    <script src={asset("/github-stars.js")} defer></script>
                </>
            )}
        </body>
    </html>
    </>
    );
};
