import { Clock, Send, Smartphone } from "lucide"
import { TAB_ICONS } from "../../tabs"
import { isSetUp, meters, type Meter } from "../derived"
import { tr } from "../i18n"
import { stores } from "../stores"
import { Icon } from "./Icon"

/** Stands for the label when the bar is too narrow for words (style.css). */
const ICONS: Record<Meter["key"], typeof Send> = { credits: Send, daily_messages: Clock, contacts: TAB_ICONS.contacts, groups: TAB_ICONS.groups, templates: TAB_ICONS.templates, schedules: TAB_ICONS.scheduling, devices: Smartphone }

/** Messages sent and how much of each limit is used. All derived from the stores, so any change to them updates the bar. */
export function StatusBar() {
    const t = tr().dash.status
    const contacts = stores.contacts.use().data
    const groups = stores.groups.use().data
    const templates = stores.templates.use().data
    const schedules = stores.schedules.use().data
    const credits = stores.credits.use().data
    const devices = stores.devices.use().data
    const limits = stores.limits.use().data
    if (!contacts || !groups || !templates || !schedules || !devices || !credits || !limits) return <div class="statusbar" role="group" aria-label={t.aria}></div>
    return (
        <div class="statusbar" role="group" aria-label={t.aria}>
            {meters({ contacts, groups, templates, schedules, devices, credits, limits }).map((m) => {
                const label = m.key === "credits" ? t.messages : t[m.key]
                const used = m.key === "credits" ? t.messagesTitle(m.used, m.max) : t.usedTitle(m.used, m.max)
                return (
                    <a class={`meter ${m.level}`} href={isSetUp(devices) ? "#usage" : undefined} title={`${label.charAt(0).toLocaleUpperCase()}${label.slice(1)}: ${used}`}>
                        <span class="meter-head">
                            <Icon icon={ICONS[m.key]} size={16} />
                            <span class="meter-label">{label}</span>
                            <strong dir="ltr">{m.text}</strong>
                        </span>
                        <span class="bar"><span style={`width:${Math.max(0, Math.min(100, m.pct))}%`}></span></span>
                    </a>
                )
            })}
        </div>
    )
}
