import { useEffect, useState } from "hono/jsx/dom"
import { useReadOnly } from "../read-only"
import { switchHref, tr } from "../i18n"
import { env } from "../env"
import { stores } from "../stores"
import { langs, LANGS } from "../../i18n/langs"
import { ConfirmDialog } from "./Confirm"
import { CrashFeedback } from "./CrashFeedback"
import { BookOpen, Languages, LogOut } from "lucide"
import type { TabId } from "../../i18n"
import { TAB_ICONS, TAB_IDS } from "../../tabs"
import { Icon } from "./Icon"
import { Analytics } from "./Analytics"
import { Contacts } from "./Contacts"
import { Groups } from "./Groups"
import { Queue } from "./Queue"
import { Referral } from "./Referral"
import { Scheduling } from "./Scheduling"
import { Setup } from "./Setup"
import { isSetUp, openTab } from "../derived"
import { LiveControls } from "./LiveControls"
import { FooterNotice } from "./FooterNotice"
import { Usage } from "./Usage"
import { Templates } from "./Templates"

function useHash(): string {
    const [hash, setHash] = useState(location.hash)
    useEffect(() => {
        const on = () => setHash(location.hash)
        addEventListener("hashchange", on)
        on() // the hash may have changed between the first render and this effect
        return () => removeEventListener("hashchange", on)
    }, [])
    return hash
}

/** Tab bodies other tasks fill in: until then a placeholder. */
const BODIES: Partial<Record<TabId, () => unknown>> = { contacts: Contacts, groups: Groups, templates: Templates, scheduling: Scheduling, queue: Queue, analytics: Analytics, usage: Usage, referral: Referral, setup: Setup }

export function App() {
    const t = tr()
    const hash = useHash()
    const setUp = isSetUp(stores.devices.use().data ?? [])
    const tab = openTab(hash, setUp)
    const label = t.dash.tabs[tab]
    useEffect(() => void (document.title = t.pageTitle(label)), [label])
    const credits = stores.credits.use().data
    const readOnly = useReadOnly()
    const Body = BODIES[tab] as (() => any) | undefined
    return (
        <>
            <div class="shell">
                <aside class="sidebar">
                    <a class="brand" href="/">
                        <img src={env().assets.logo} alt="" width="28" height="28" />
                        berta.co
                    </a>
                    <nav>
                        {TAB_IDS.map((id) => {
                            const locked = !setUp && id !== "setup"
                            return <a href={locked ? undefined : `#${id}`} aria-disabled={locked ? "true" : undefined} title={locked ? t.dash.setupNeeded : undefined} data-tab={id} class={id === tab ? "active" : undefined} aria-current={id === tab ? "page" : undefined}>
                                <Icon icon={TAB_ICONS[id]} />
                                {t.dash.tabs[id]}
                                {id === "usage" && credits?.low && <span class="dot" title={t.dash.lowCredits} aria-label={t.dash.lowCredits}></span>}
                            </a>
                        })}
                    </nav>
                    <form method="post" action="/logout">
                        <button type="submit" class="signout">
                            <Icon icon={LogOut} />
                            {t.dash.signOut}
                        </button>
                    </form>
                </aside>
                <main class="content">
                    <LiveControls menu={
                        <details class="lang-menu">
                            <summary aria-label={t.layout.language} title={t.layout.language}>
                                <Icon icon={Languages} class="lang-icon" />
                                <span>{langs[t.lang].name}</span>
                            </summary>
                            <ul>
                                {LANGS.map((l) => (
                                    <li>
                                        <a href={switchHref(l)} hreflang={l} lang={l} dir={langs[l].dir} aria-current={l === t.lang ? "true" : undefined}>{langs[l].name}</a>
                                    </li>
                                ))}
                            </ul>
                        </details>
                    }>
                        {readOnly && <p class="readonly-notice" role="note">{t.dash.readOnly}</p>}
                    </LiveControls>
                    <FooterNotice />
                    <section id={tab} class="tab">
                        <header class="tab-head">
                            <h1>{label}</h1>
                            <a class="guide-link small muted" href={`/${env().lang}/guide#${tab}`} target="_blank" rel="noopener">
                                <Icon icon={BookOpen} size={16} />
                                {t.layout.guide}
                            </a>
                        </header>
                        {Body ? <Body /> : <p class="muted">Loading…</p>}
                    </section>
                </main>
            </div>
            <ConfirmDialog />
            <CrashFeedback />
        </>
    )
}
