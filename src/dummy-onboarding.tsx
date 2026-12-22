// A public preview of the onboarding (/<lang>/dummy-onboarding): the dashboard's real component with an in-memory API, so the flow
// can be reviewed without signing in. Nothing is saved or sent; it is never indexed, cached or counted as a page view
// (src/seo.ts `isPublicPage` does not list it).
import { Hono } from "hono"
import { raw } from "hono/html"
import { asset, greetingAssets } from "./assets"
import { bootJson } from "./boot"
import { langs } from "./i18n/langs"
import { Layout } from "./layout"
import type { LangEnv } from "./pages"

const STEPS = ["questionnaire", "pair", "skipreason", "greeting", "test"]

export const dummyOnboardingPage = new Hono<LangEnv>()
dummyOnboardingPage.get("/", (c) => {
    const lang = c.get("lang")
    const t = langs[lang]
    const q = (k: string) => c.req.query(k)
    const step = STEPS.includes(q("step") ?? "") ? q("step") : "questionnaire"
    const pairing = q("mobile") === "1" ? "code" : q("desktop") === "1" ? "qr" : null
    const boot = { dummy: true, step, pairing, fail: q("fail") === "1", env: { lang, wsUrl: "", assets: { logo: asset("/logo.svg"), qrcode: asset("/qrcode.mjs"), firebaseSdk: asset("/firebase-messaging.js"), claude: asset("/icon/claude.svg"), openai: asset("/icon/openai.svg"), gemini: asset("/icon/gemini.svg"), greetings: greetingAssets() } } }
    c.header("X-Robots-Tag", "noindex")
    c.header("Cache-Control", "no-store")
    return c.html(
        <Layout title={t.pageTitle(t.dash.onboarding.dummyTitle)} path="/dummy-onboarding" lang={lang} app>
            <div id="root"></div>
            <script id="boot" type="application/json">{raw(bootJson(boot))}</script>
            <script type="module" src={asset("/build/main.js")}></script>
        </Layout>,
    )
})
