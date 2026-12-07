// Where a user who is not active yet is sent (see src/waitlist.ts): /<lang>/waitlist explains the flow and offers logout.
// Everyone else who opens it goes to the dashboard.
import { Hono } from "hono"
import type { Lang } from "./i18n"
import { langs } from "./i18n/langs"
import { Layout } from "./layout"
import type { LangEnv } from "./pages"
import { getSession } from "./session"
import { isActive } from "./waitlist"

export const WaitlistPage = ({ lang }: { lang: Lang }) => {
    const t = langs[lang].waitlist
    return (
        <Layout title={langs[lang].pageTitle(t.title)} path="/waitlist" lang={lang}>
            <main class="doc">
                <article>
                    <h1>{t.title}</h1>
                    <p>{t.body}</p>
                    <form method="post" action="/logout">
                        <button type="submit" class="secondary">{t.logout}</button>
                    </form>
                </article>
            </main>
        </Layout>
    )
}

export const waitlistPage = new Hono<LangEnv>()
waitlistPage.get("/", async (c) => {
    const lang = c.get("lang")
    const session = getSession(c)
    if (!session || (await isActive(session.user_id))) return c.redirect(`/${lang}/dash`)
    return c.html(<WaitlistPage lang={lang} />)
})
