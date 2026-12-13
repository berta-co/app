import { render } from "hono/jsx/dom"
import { dashApi } from "./api"
import { App } from "./components/App"
import { watchCrashes } from "./crash"
import { detectTimezone } from "./detect-timezone"
import { startRecording } from "./start-recording"
import { attachPoll, attachServiceWorker, attachVisibility, createLive, receivingLive } from "./live"
import { setEnv } from "./env"
import type { Lang } from "../i18n"
import { setLang } from "./i18n"
import { initStores, type Boot, type Env } from "./stores"
import { DummyOnboarding } from "./components/DummyOnboarding"
import { setPairingDefault, type OnboardingState, type PairMode } from "./onboarding-api"
import { TAB_ID, bindSync } from "./sync"

/** What the public preview page embeds (src/dummy-onboarding.tsx). */
type DummyBoot = { dummy: true; step: OnboardingState["step"]; pairing: PairMode | null; fail: boolean; env: { lang: Lang } }

const root = document.getElementById("root")
const boot = document.getElementById("boot")
if (root && boot) {
    const data = JSON.parse(boot.textContent ?? "{}") as Boot | DummyBoot
    if ("dummy" in data) {
        // The public preview (src/dummy-onboarding.tsx): no stores, no sync, no server calls.
        setEnv(data.env as Env)
        setLang(data.env.lang)
        setPairingDefault(data.pairing)
        render(<DummyOnboarding lang={data.env.lang} start={data.step} fail={data.fail} />, root)
    } else {
        watchCrashes()
        setEnv(data.env)
        setLang(data.env.lang)
        const stores = initStores(data)
        bindSync(stores)
        if ("serviceWorker" in navigator) attachServiceWorker(createLive(stores), navigator.serviceWorker, TAB_ID)
        attachVisibility(stores)
        attachPoll(stores, { receiving: () => receivingLive() })
        render(<App />, root)
        void startRecording(data.env.recording)
        void detectTimezone(data.env.detectTimezone, (timezone) => dashApi.timezone.$post({ json: { timezone } }), Intl.DateTimeFormat().resolvedOptions().timeZone)
    }
}
