import { asset, greetingAssets } from "./assets"
import { Hono } from "hono"
import { raw } from "hono/html"
import { config } from "../config"
import { db } from "../db"
import { getTimezone, listContacts, listDevices, listGroupSchedules, listGroups, listSchedules, listTemplates } from "./api"
import { bootJson } from "./boot"
import { reportChanges } from "./changes"
import { recordingFor } from "./recording"
import { ADDONS, PACKS, dodoMode } from "./billing"
import { dashData, getApps, getCreditPacks, getCreditsView, getLimitsView, getOnboardingDetail, reportOnboarding } from "./dash-data"
import { Layout } from "./layout"
import { ADDON, LOW_CREDITS } from "./limits"
import { LoggedOutPage } from "./login"
import { forgetForMeta } from "./meta"
import { origin } from "./origin"
import { resourceUrl } from "./oauth"
import { clearSession, getSession } from "./session"
import { isActive } from "./waitlist"
import { TermsPage, acceptTerms, hasAcceptedTerms, pairParam, rememberTerms } from "./terms"
import { getCookie } from "hono/cookie"
import { LANG_COOKIE, langs, pickLang } from "./i18n/langs"
import type { LangEnv } from "./pages"

const secure = process.env.NODE_ENV === "production"

type Env = { Variables: { user_id: number } }
export const dash = new Hono<Env>()

// Everything under /dash (the JSON data and writes the dashboard client uses) needs a valid session. The page itself is at /<lang>/dash (`dashPage`).
dash.use("*", async (c, next) => {
    const session = getSession(c)
    if (!session) return c.redirect("/login")
    // Waitlisted users get nothing here (src/waitlist.ts); read from the database every time.
    if (!(await isActive(session.user_id))) return c.json({ error: "waitlist" }, 403)
    c.set("user_id", session.user_id)
    await next()
})

// The answer to the terms dialog (`TermsPage`): a plain form post, the only thing here that works before accepting.
dash.post("/terms", async (c) => {
    const lang = pickLang(getCookie(c, LANG_COOKIE), c.req.header("accept-language"))
    const form = await c.req.parseBody()
    if (form.decision !== "accept") {
        clearSession(c)
        return c.redirect(`/${lang}`, 303)
    }
    await acceptTerms(c.get("user_id"))
    rememberTerms(c, c.get("user_id"))
    const pair = pairParam(form.pair)
    return c.redirect(`/${lang}/dash${pair ? `?pair=${pair}#setup` : ""}`, 303)
})

dash.use("*", async (c, next) => {
    if (!(await hasAcceptedTerms(c, c.get("user_id")))) return c.json({ error: "terms_required" }, 403)
    await next()
})

dash.use("*", reportChanges)
dash.route("/", dashData)

/** The dashboard is a client app (src/client): this serves its shell with every store's initial value embedded, so it renders without a request waterfall. */
export const dashPage = new Hono<LangEnv>()
// A login prompt or a private app: not for search results. Not blocked in robots.txt, so crawlers can read this.
dashPage.use("*", async (c, next) => {
    c.header("X-Robots-Tag", "noindex")
    await next()
})
dashPage.get("/", async (c) => {
    const lang = c.get("lang")
    const t = langs[lang]
    const session = getSession(c)
    // Logged out: a login prompt (nothing else is public here).
    if (!session)
        return c.html(
            <LoggedOutPage title={t.pageTitle(t.common.dash)} path="/dash" lang={lang}>
                <p class="muted">{t.login.dashboardPrompt}</p>
            </LoggedOutPage>,
        )
    const user_id = session.user_id
    await forgetForMeta(c, user_id)
    // Emails are written in the language the dashboard was last opened in.
    await db.updateTable("users").set({ lang }).where("user_id", "=", user_id).where("lang", "<>", lang).execute()
    if (!(await isActive(user_id))) return c.redirect(`/${lang}/waitlist`)
    if (!(await hasAcceptedTerms(c, user_id))) return c.html(<TermsPage lang={lang} pair={pairParam(c.req.query("pair"))} />)
    const base = origin(c)
    const url = new URL(c.req.url)
    // The browser talks to the worker's pairing WebSocket directly. In production both live on the
    // same host (routed by path); locally the worker listens on its own port.
    const wsUrl = secure ? `wss://${url.host}/wa/pair` : `ws://${url.hostname}:${config.wa.wsPort}/wa/pair`
    const { timezone_set } = await db.selectFrom("users").select("timezone_set").where("user_id", "=", user_id).executeTakeFirstOrThrow()
    const [me, devices, apps, contacts, groups, templates, schedules, group_schedules, credits, credit_packs, limits, onboardingDetail] = await Promise.all([
        getTimezone(user_id),
        listDevices(user_id, base),
        getApps(user_id),
        listContacts(user_id),
        listGroups(user_id),
        listTemplates(user_id, base),
        listSchedules(user_id),
        listGroupSchedules(user_id),
        getCreditsView(user_id),
        getCreditPacks(user_id),
        getLimitsView(user_id),
        getOnboardingDetail(user_id),
    ])
    const { view: onboarding, newlyPaired, newlyDone } = onboardingDetail
    reportOnboarding(c, { newlyPaired, newlyDone })
    const boot = { me, devices, apps, contacts, groups, templates, schedules, group_schedules, credits, credit_packs, limits, onboarding, env: { lang, wsUrl, firebase: config.firebase, dodoMode: dodoMode(), mcpUrl: resourceUrl(c), packs: PACKS, addons: ADDONS, addonPriceUsd: ADDON.priceUsd, lowCredits: LOW_CREDITS, detectTimezone: !timezone_set, recording: recordingFor(c), assets: { logo: asset("/logo.svg"), qrcode: asset("/qrcode.mjs"), firebaseSdk: asset("/firebase-messaging.js"), claude: asset("/icon/claude.svg"), openai: asset("/icon/openai.svg"), gemini: asset("/icon/gemini.svg"), greetings: greetingAssets() } } }
    return c.html(
        <Layout title={t.pageTitle(t.common.dash)} path="/dash" lang={lang} app>
            <div id="root"></div>
            <script id="boot" type="application/json">{raw(bootJson(boot))}</script>
            <script src={asset("/dodo-checkout.js")}></script>
            <script src={asset("/lang-menu.js")} defer></script>
            <script type="module" src={asset("/build/main.js")}></script>
        </Layout>,
    )
})
