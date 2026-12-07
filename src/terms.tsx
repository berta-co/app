// Nobody uses the dashboard before accepting the terms of service. Acceptances are rows in `terms_acceptances`; a signed
// cookie remembers one so that not every request reads the database. Enforced for the dashboard page (src/dash.tsx), its
// data and writes (/dash/*) and the web API (/api/*). Allowing an assistant accepts them too (src/oauth.tsx), and
// pairing by link code over MCP needs them (src/api.ts).
import { sign, unsign } from "cookie-signature"
import type { Context } from "hono"
import { getCookie, setCookie } from "hono/cookie"
import { db } from "../db"
import type { Lang } from "./i18n"
import { LANGS, langs } from "./i18n/langs"
import { Layout } from "./layout"
import { SESSION_MAX_AGE_S } from "./limits"
import { cookieSecret } from "./session"

/** The terms users must have accepted. Change it (to the date of the change) when they change materially: everyone is asked again. */
export const TERMS_VERSION = "2026-11-26"
export const TERMS_COOKIE = "terms"
const secure = process.env.NODE_ENV === "production"

export const acceptTerms = async (user_id: number) => {
    await db.insertInto("terms_acceptances").values({ user_id, version: TERMS_VERSION }).onConflict((oc) => oc.doNothing()).execute()
}

// The payload names the user and the version, so a cookie never covers another account or newer terms.
const payload = (user_id: number) => JSON.stringify({ user_id, terms: TERMS_VERSION })

export const rememberTerms = (c: Context, user_id: number) =>
    setCookie(c, TERMS_COOKIE, sign(payload(user_id), cookieSecret()), { httpOnly: true, sameSite: "Lax", secure, path: "/", maxAge: SESSION_MAX_AGE_S })

/** Has the user accepted the current terms, as the database has it? */
export const termsAccepted = async (user_id: number) =>
    !!(await db.selectFrom("terms_acceptances").select("user_id").where("user_id", "=", user_id).where("version", "=", TERMS_VERSION).executeTakeFirst())

/** Has the logged-in user accepted the current terms? From the cookie; else from the database, which then sets the cookie. */
export const hasAcceptedTerms = async (c: Context, user_id: number) => {
    const cookie = getCookie(c, TERMS_COOKIE)
    if (cookie && unsign(cookie, cookieSecret()) === payload(user_id)) return true
    const accepted = await termsAccepted(user_id)
    if (accepted) rememberTerms(c, user_id)
    return accepted
}

/** What /<lang>/dash shows until the user decides: a dialog over an otherwise empty page (no script needed). */
/** The device a pairing link (`?pair=<id>`) names, if it is one: kept through the terms dialog. */
export const pairParam = (v: unknown): string | undefined => (typeof v === "string" && /^[1-9]\d{0,9}$/.test(v) ? v : undefined)

export const TermsPage = ({ lang, pair }: { lang: Lang; pair?: string }) => {
    const t = langs[lang].terms
    return (
        <Layout title={langs[lang].pageTitle(t.title)} path="/dash" lang={lang} app>
            <div class="terms-backdrop">
                <dialog open class="terms" aria-labelledby="terms-title">
                    <h1 id="terms-title">{t.title}</h1>
                    <p>
                        {t.agree} <a href={`/${lang}/terms`} target="_blank" rel="noopener">{t.link}</a>.
                    </p>
                    <p class="muted small">{t.unofficial}</p>
                    <form method="post" action="/dash/terms" class="row">
                        {pair && <input type="hidden" name="pair" value={pair} />}
                        <button type="submit" name="decision" value="reject" class="secondary">{t.reject}</button>
                        <button type="submit" name="decision" value="accept">{t.accept}</button>
                    </form>
                    <p class="small">
                        {LANGS.filter((l) => l !== lang).map((l) => <a href={`/${l}/dash`} hreflang={l} lang={l} dir={langs[l].dir}>{langs[l].name}</a>)}
                    </p>
                </dialog>
            </div>
        </Layout>
    )
}
