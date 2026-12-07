// /activate/<token>: the button of a waitlist invitation (src/invite-token.ts, job/invite.ts). Public: the signed token is
// the only credential. Opening it changes nothing, since mail scanners fetch links; the POST takes a spot if one is free.
import { Hono, type Context } from "hono"
import { getCookie } from "hono/cookie"
import { db } from "../db"
import { notifyDiscord } from "./discord"
import type { Lang } from "./i18n"
import { LANG_COOKIE, langs, pickLang } from "./i18n/langs"
import { verifyInviteToken } from "./invite-token"
import { Layout } from "./layout"
import { claimSpot } from "./waitlist"

type State = "ask" | "done" | "full" | "invalid"

const ActivatePage = ({ lang, state }: { lang: Lang; state: State }) => {
    const t = langs[lang].activate
    return (
        <Layout title={langs[lang].pageTitle(t.title)} lang={lang} app>
            <main class="consent">
                <div class="card">
                    <h1>{t.title}</h1>
                    <p>{t[state]}</p>
                    {state === "ask" && (
                        <form class="inline" method="post">
                            <button type="submit">{t.confirm}</button>
                        </form>
                    )}
                    {state === "done" && (
                        <p>
                            <a href={`/${lang}/dash`}>{t.dash}</a>
                        </p>
                    )}
                </div>
            </main>
        </Layout>
    )
}

/** The token's user, or undefined for a forged token or a deleted account. */
const userOf = async (token: string) => {
    const user_id = verifyInviteToken(token)
    if (user_id === null) return undefined
    return db.selectFrom("users").select(["user_id", "lang", "activated_at"]).where("user_id", "=", user_id).executeTakeFirst()
}

const page = (c: Context, state: State, lang?: Lang) => {
    c.header("Cache-Control", "no-store")
    c.header("X-Robots-Tag", "noindex")
    return c.html(<ActivatePage lang={lang ?? pickLang(getCookie(c, LANG_COOKIE), c.req.header("accept-language"))} state={state} />, state === "invalid" ? 404 : 200)
}

export const activatePage = new Hono()
activatePage.get("/:token", async (c) => {
    const user = await userOf(c.req.param("token"))
    if (!user) return page(c, "invalid")
    return user.activated_at ? c.redirect(`/${user.lang}/dash`) : page(c, "ask", user.lang)
})
activatePage.post("/:token", async (c) => {
    const user = await userOf(c.req.param("token"))
    if (!user) return page(c, "invalid")
    const result = await claimSpot(user.user_id)
    if (result === "gone") return page(c, "invalid")
    if (result === "active") return c.redirect(`/${user.lang}/dash`)
    if (result === "full") return page(c, "full", user.lang)
    notifyDiscord("signup", `user #${user.user_id} activated from an invitation`)
    return page(c, "done", user.lang)
})
