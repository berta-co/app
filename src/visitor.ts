// Who made a request, for the measurements (src/posthog.ts, src/meta.ts, src/recording.ts): bots, prefetches and requests
// without an address are not people.
import type { Context } from "hono"

const NOT_A_PERSON = /bot|crawl|spider|slurp|preview|headless|lighthouse|facebookexternalhit|whatsapp/i

/** The visitor's address, as Cloudflare in front of the app reports it. */
export const clientIp = (c: Context): string | null => c.req.header("cf-connecting-ip") || null

/** The visitor's country (two letters), as Cloudflare reports it. */
export const clientCountry = (c: Context): string | null => c.req.header("cf-ipcountry")?.toUpperCase() || null

export function visitorOf(c: Context): { ip: string; agent: string } | null {
    const ip = clientIp(c)
    const agent = c.req.header("user-agent") ?? ""
    const purpose = `${c.req.header("sec-purpose")} ${c.req.header("purpose")}`
    if (!ip || !agent.startsWith("Mozilla/") || NOT_A_PERSON.test(agent) || purpose.includes("prefetch")) return null
    return { ip, agent }
}

/** Where consent would be needed first: the EU (with its outermost regions), the EEA, the UK and its dependencies, Switzerland. */
const CONSENT_COUNTRIES = new Set(
    "AT BE BG HR CY CZ DK EE FI FR DE GR HU IE IT LV LT LU MT NL PL PT RO SK SI ES SE IS LI NO CH GB GI GG IM JE AX GF GP MF MQ RE YT".split(" "),
)

/** Did this request say that Meta must not hear about its sender: it came from where consent is needed, or with Global Privacy Control. */
export function optsOut(c: Context): boolean {
    return c.req.header("sec-gpc") === "1" || CONSENT_COUNTRIES.has(clientCountry(c) ?? "")
}

/**
 * May this visitor be measured by what needs consent in Europe (Meta, session recording)? A person from a known country
 * outside it, without Global Privacy Control.
 */
export function mayMeasure(c: Context): boolean {
    const country = clientCountry(c)
    if (!country || country === "XX" || !/^[A-Z]{2}$/.test(country) || CONSENT_COUNTRIES.has(country)) return false
    return !optsOut(c) && visitorOf(c) !== null
}
