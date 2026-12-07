// /stop/<token>: where a message's removal link leads (src/removals.ts). Public: the signed token is the only credential.
// Opening it changes nothing, since chat apps and scanners fetch links; only the button's POST records the removal.
import { Hono, type Context } from "hono"
import { getCookie } from "hono/cookie"
import type { Lang } from "./i18n"
import { LANG_COOKIE, langs, pickLang } from "./i18n/langs"
import { Layout } from "./layout"
import { isOptedOut, remove, verifyRemovalToken, type Removal } from "./removals"

type State = { kind: "ask"; removal: Removal } | { kind: "done"; removal: Removal } | { kind: "invalid" }

const RemovalPage = ({ lang, state }: { lang: Lang; state: State }) => {
    const t = langs[lang].removal
    const sender = state.kind !== "invalid" && state.removal.sender_phone ? <bdi dir="ltr">+{state.removal.sender_phone}</bdi> : null
    return (
        <Layout title={langs[lang].pageTitle(t.title)} lang={lang} app>
            <main class="consent">
                <div class="card">
                    <h1>{t.title}</h1>
                    {state.kind === "invalid" ? (
                        <p>{t.invalid}</p>
                    ) : (
                        <>
                            {sender && <p class="redirect-host">{sender}</p>}
                            <p>{state.kind === "ask" ? t.ask : t.done}</p>
                            {state.kind === "ask" && (
                                <form class="inline" method="post">
                                    <button type="submit" class="danger">{t.confirm}</button>
                                </form>
                            )}
                        </>
                    )}
                </div>
            </main>
        </Layout>
    )
}

export const removalPage = new Hono()
const page = (c: Context, state: State) => {
    c.header("Cache-Control", "no-store")
    c.header("X-Robots-Tag", "noindex")
    return c.html(<RemovalPage lang={pickLang(getCookie(c, LANG_COOKIE), c.req.header("accept-language"))} state={state} />, state.kind === "invalid" ? 404 : 200)
}
removalPage.get("/:token", async (c) => {
    const removal = verifyRemovalToken(c.req.param("token"))
    if (!removal) return page(c, { kind: "invalid" })
    return page(c, { kind: (await isOptedOut(removal)) ? "done" : "ask", removal })
})
removalPage.post("/:token", async (c) => {
    const removal = verifyRemovalToken(c.req.param("token"))
    if (!removal) return page(c, { kind: "invalid" })
    await remove(removal)
    return page(c, { kind: "done", removal })
})
