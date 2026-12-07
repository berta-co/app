// The page of an address that leads nowhere (the response's status stays 404).
import type { Lang } from "./i18n"
import { langs } from "./i18n/langs"
import { Layout } from "./layout"

export const NotFoundPage = ({ lang }: { lang: Lang }) => {
    const t = langs[lang].notFound
    return (
        <Layout title={langs[lang].pageTitle(t.title)} lang={lang}>
            <main class="doc">
                <article>
                    <h1>{t.title}</h1>
                    <p>{t.body}</p>
                    <ul>
                        <li><a href={`/${lang}`}>{t.home}</a></li>
                        <li><a href={`/${lang}/guide`}>{langs[lang].layout.guide}</a></li>
                        <li><a href={`/${lang}/blog`}>{langs[lang].layout.blog}</a></li>
                    </ul>
                </article>
            </main>
        </Layout>
    )
}
