// Inline text as data: a string, or a list of strings and marks. Blog posts (src/blog/) and walkthrough captions are
// written this way, so nothing stored is ever read as HTML: a string is always shown as text.
import type { Child } from "hono/jsx"
import { ADDON, BASE, FREE_CREDITS, MESSAGE_MAX, RUN_LATE_MS } from "./limits"
import { SITE_ORIGIN } from "./origin"

/** The app's values a text can name; filled in when it is drawn, so a changed limit or price reaches old posts. */
export const VARIABLES = {
    free_credits: String(FREE_CREDITS),
    message_max: String(MESSAGE_MAX),
    stale_hours: String(RUN_LATE_MS / 3600_000),
    base_contacts: String(BASE.contacts),
    base_groups: String(BASE.groups),
    base_templates: String(BASE.templates),
    base_schedules: String(BASE.schedules),
    base_devices: String(BASE.devices),
    base_daily_messages: String(BASE.daily_messages),
    addon_price: ADDON.priceUsd.toFixed(2),
    site_origin: SITE_ORIGIN,
    mcp_url: `${SITE_ORIGIN}/mcp`,
} as const
export type Variable = keyof typeof VARIABLES

export type Span = string | { b: Text } | { code: Text } | { href: string; text: Text } | { ltr: string } | { var: Variable }
export type Text = string | Span[]

/** A link that leaves berta.co: opened in a new tab. */
const isExternal = (href: string) => href.startsWith("https://") && href !== SITE_ORIGIN && !href.startsWith(`${SITE_ORIGIN}/`)

const span = (s: Span): Child => {
    if (typeof s === "string") return s
    if ("b" in s) return <b><RichText text={s.b} /></b>
    if ("code" in s) return <code><RichText text={s.code} /></code>
    if ("ltr" in s) return <bdi dir="ltr">{s.ltr}</bdi>
    if ("var" in s) return VARIABLES[s.var]
    const out = isExternal(s.href)
    return <a href={s.href} target={out ? "_blank" : undefined} rel={out ? "noopener" : undefined}><RichText text={s.text} /></a>
}

export const RichText = ({ text }: { text: Text }) => <>{typeof text === "string" ? text : text.map(span)}</>

/** The words without the marks (alt texts, button names). */
export const plainText = (text: Text): string =>
    typeof text === "string"
        ? text
        : text.map((s) => (typeof s === "string" ? s : "b" in s ? plainText(s.b) : "code" in s ? plainText(s.code) : "ltr" in s ? s.ltr : "var" in s ? VARIABLES[s.var] : plainText(s.text))).join("")

const ENTITIES: Record<string, string> = { "&lt;": "<", "&gt;": ">", "&amp;": "&", "&quot;": '"', "&#39;": "'" }
const decode = (s: string) => s.replace(/&(lt|gt|amp|quot|#39);/g, (e) => ENTITIES[e]!)
const TAG = /<(b|code)( dir="ltr")?>(.*?)<\/\1>/s

/**
 * A walkthrough caption as recorded (walkthrough/run.ts writes the script's `<b>` and `<code>`, optionally with
 * dir="ltr") turned into marks. Anything else stays text.
 */
export function captionText(html: string): Text {
    const spans = (s: string): Span[] => {
        const m = TAG.exec(s)
        if (!m) return s ? [decode(s)] : []
        const [all, tag, ltr, inside] = m as unknown as [string, "b" | "code", string | undefined, string]
        const content: Text = ltr ? [{ ltr: decode(inside) }] : simplest(spans(inside))
        return [...spans(s.slice(0, m.index)), tag === "b" ? { b: content } : { code: content }, ...spans(s.slice(m.index + all.length))]
    }
    const simplest = (list: Span[]): Text => (list.length === 1 && typeof list[0] === "string" ? list[0] : list)
    return simplest(spans(html))
}
