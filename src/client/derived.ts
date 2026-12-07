// Values the dashboard derives from the stores (nothing here is stored or pushed): usage meters, messages sent, per-device schedule counts.
import type { LimitsView } from "../dash-data"
import type { TabId } from "../i18n"
import { TAB_IDS } from "../tabs"

export type Meter = { key: "credits" | "daily_messages" | "contacts" | "groups" | "templates" | "schedules" | "devices"; text: string; used: number; max: number; pct: number; level: "green" | "yellow" | "red" }
export type CreditsView = { balance: number; granted: number; low: boolean }

const level = (pct: number): Meter["level"] => (pct >= 90 ? "red" : pct >= 70 ? "yellow" : "green")

/** Messages first (sent of the credits granted), then those sent in the last 24 hours (counted by the server), contacts, groups, templates, schedules (finished ones are free) and devices. All fill with what is used; messages are also red when credits are low. */
export function meters(input: { contacts: unknown[]; groups: unknown[]; templates: unknown[]; schedules: { completed: boolean }[]; devices: unknown[]; credits: CreditsView; limits: LimitsView }): Meter[] {
    const used = { credits: sentCount(input.credits), daily_messages: input.limits.sent_24h, contacts: input.contacts.length, groups: input.groups.length, templates: input.templates.length, schedules: input.schedules.filter((s) => !s.completed).length, devices: input.devices.length }
    const max = { credits: input.credits.granted, daily_messages: input.limits.max_daily_messages, contacts: input.limits.max_contacts, groups: input.limits.max_groups, templates: input.limits.max_templates, schedules: input.limits.max_schedules, devices: input.limits.max_devices }
    return (["credits", "daily_messages", "contacts", "groups", "templates", "schedules", "devices"] as const).map((key) => {
        const pct = max[key] > 0 ? (used[key] / max[key]) * 100 : 100
        return { key, text: `${used[key]} / ${max[key]}`, used: used[key], max: max[key], pct, level: key === "credits" && input.credits.low ? "red" : level(pct) }
    })
}

export const sentCount = (credits: CreditsView): number => credits.granted - credits.balance

export const deviceScheduleCount = (schedules: { device_id: number }[], device_id: number): number => schedules.filter((s) => s.device_id === device_id).length

/** Whether a device was ever paired (a logged-out one keeps its number): the server's rule for writing (`isSetUp`). Until then the dashboard offers no way to connect an assistant. */
export const isSetUp = (devices: { paired: boolean; phone_number: string | null }[]): boolean => devices.some((d) => d.paired || d.phone_number !== null)

/** The tab to show for the URL hash (#contacts, ...). Everything but Setup is locked until a device was paired; unknown hashes are Setup too. */
export const openTab = (hash: string, setUp: boolean): TabId => (setUp && TAB_IDS.find((id) => id === hash.slice(1))) || "setup"

/** The unpaired device the page's `?pair=<id>` names (the link pair_device gives): its QR dialog opens at once. */
export function pairTarget<D extends { device_id: number; paired: boolean }>(search: string, devices: D[]): D | null {
    const id = new URLSearchParams(search).get("pair")
    return devices.find((d) => !d.paired && String(d.device_id) === id) ?? null
}
