import { render } from "hono/jsx/dom"
import { dashApi } from "./api"
import { App } from "./components/App"
import { watchCrashes } from "./crash"
import { detectTimezone } from "./detect-timezone"
import { startRecording } from "./start-recording"
import { attachPoll, attachServiceWorker, attachVisibility, createLive, receivingLive } from "./live"
import { setEnv } from "./env"
import { setLang } from "./i18n"
import { initStores, type Boot } from "./stores"
import { TAB_ID, bindSync } from "./sync"

const root = document.getElementById("root")
const boot = document.getElementById("boot")
if (root && boot) {
    watchCrashes()
    const data = JSON.parse(boot.textContent ?? "{}") as Boot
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
