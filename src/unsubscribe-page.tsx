// /unsubscribe/<token>: the opt-out link of promotional emails (src/unsubscribe.ts). Public: the signed token is the only
// credential. Opening it changes nothing, since mail scanners fetch links; the POST opts out, whether it comes from the
// button or from the mail app's own unsubscribe button (List-Unsubscribe one-click, so no cookie and any origin).
import { Hono, type Context } from "hono"
import { getCookie } from "hono/cookie"
import { db } from "../db"
import type { Lang } from "./i18n"
import { LANG_COOKIE, langs, pickLang } from "./i18n/langs"
import { Layout } from "./layout"
import { unsubscribe, verifyUnsubscribeToken } from "./unsubscribe"

type State = "ask" | "done" | "invalid"

const UnsubscribePage = ({ lang, state }: { lang: Lang; state: State }) => {
    const t = langs[lang].unsubscribe
    return (
        <Layout title={langs[lang].pageTitle(t.title)} lang={lang} app>
            <main class="consent">
                <div class="card">
                    <h1>{t.title}</h1>
                    <p>{t[state]}</p>
                    {state === "ask" && (
                        <form class="inline" method="post">
                            <button type="submit" class="danger">{t.confirm}</button>
                        </form>
                    )}
                </div>
            </main>
        </Layout>
    )
}

/** The token's user, or undefined for a forged token or a deleted account. */
const userOf = async (token: string) => {
    const user_id = verifyUnsubscribeToken(token)
    if (user_id === null) return undefined
    return db.selectFrom("users").select(["user_id", "lang", "email_opt_out_at"]).where("user_id", "=", user_id).executeTakeFirst()
}

const page = (c: Context, state: State, lang?: Lang) => {
    c.header("Cache-Control", "no-store")
    c.header("X-Robots-Tag", "noindex")
    return c.html(<UnsubscribePage lang={lang ?? pickLang(getCookie(c, LANG_COOKIE), c.req.header("accept-language"))} state={state} />, state === "invalid" ? 404 : 200)
}

export const unsubscribePage = new Hono()
unsubscribePage.get("/:token", async (c) => {
    const user = await userOf(c.req.param("token"))
    return user ? page(c, user.email_opt_out_at ? "done" : "ask", user.lang) : page(c, "invalid")
})
unsubscribePage.post("/:token", async (c) => {
    const user = await userOf(c.req.param("token"))
    if (!user) return page(c, "invalid")
    await unsubscribe(user.user_id)
    return page(c, "done", user.lang)
})
