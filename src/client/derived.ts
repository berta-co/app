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

export type OnbStep = "pair" | "skipreason" | "questionnaire" | "greeting" | "test"

/** The onboarding step to keep showing although the server says `serverStep`: the test or greeting screen, once the server marked it done, until the user continues or skips (`released`). Else null (follow the server). */
export const holdStep = (rendered: OnbStep | null, serverStep: OnbStep | "done", released: boolean): "test" | "greeting" | null =>
    (rendered === "test" || rendered === "greeting") && serverStep === "done" && !released ? rendered : null

/** The dashboard gate's lifecycle: what the onboarding last showed and whether the user already left the test screen (Continue or Skip, possibly before the server said "done"). Released stays set until the server really goes back to an earlier step (logout, re-pair). */
export type Gate = { rendered: OnbStep | null; released: boolean }

/** The step the gate shows now: the server's, the held test screen, or null (the dashboard). */
export const gateShows = (gate: Gate, server: OnbStep | "done" | undefined): OnbStep | null =>
    !server ? null : server !== "done" ? server : holdStep(gate.rendered, server, gate.released)

/** The gate after a server update or a "release" event (Continue, Skip). */
export const gateNext = (prev: Gate, server: OnbStep | "done" | undefined, event?: "release"): Gate => {
    const released = (event === "release" && (["test", "greeting"].includes(gateShows(prev, server)!) || prev.rendered === "test" || prev.rendered === "greeting")) || (prev.released && server !== "pair" && server !== "skipreason" && server !== "questionnaire")
    const next = { rendered: prev.rendered, released }
    return { rendered: gateShows(next, server), released }
}

/** The tab to show for the URL hash (#contacts, ...); an unknown or empty hash is Contacts. */
export const openTab = (hash: string, phone = false): TabId => tabsFor(phone).find((id) => id === hash.slice(1)) ?? "contacts"

/** Tabs that computers have and phones do not. */
const COMPUTER_ONLY: readonly TabId[] = ["connections", "analytics"]

/** The tabs in menu order; Connections (AI assistants) and Analytics are not offered on phones. */
export const tabsFor = (phone: boolean): readonly TabId[] => (phone ? TAB_IDS.filter((id) => !COMPUTER_ONLY.includes(id)) : TAB_IDS)

/** The unpaired device the page's `?pair=<id>` names (the link pair_device gives): its QR dialog opens at once. */
export function pairTarget<D extends { device_id: number; paired: boolean }>(search: string, devices: D[]): D | null {
    const id = new URLSearchParams(search).get("pair")
    return devices.find((d) => !d.paired && String(d.device_id) === id) ?? null
}
