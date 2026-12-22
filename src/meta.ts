// Meta (Facebook and Instagram ads) Conversions API, from the server only: no pixel, no browser script and no cookie
// (docs/facebook-ads.md). Two kinds of reports:
// - Page views, only of visits that came from a Facebook or Instagram link: such a link (an ad, or any link posted there)
//   carries `fbclid`, which we keep in the URL of our own links and through the Google sign-in, and send as `fbc` with the
//   address and browser type.
// - The funnel of a new account: the signup (here), then its first pairing, contact, template and schedule (job/meta.ts).
//   The account is identified by a hash of its id and by that `fbc`, or without one by a hash of its email; never by
//   anything it holds.
// Nothing about visitors from Europe (or an unknown country) or from a browser with Global Privacy Control. Off unless
// config.meta.datasetId and META_CAPI_TOKEN are set in production, or a fetch is injected with setMeta.
import { sign, unsign } from "cookie-signature"
import type { Context } from "hono"
import { deleteCookie, getCookie, setCookie } from "hono/cookie"
import { config } from "../config"
import { db } from "../db"
import { reportError } from "./discord"
import { META_FBCLID_MAX, META_TEST_TTL_S, META_TIMEOUT_MS } from "./limits"
import { origin, SITE_ORIGIN } from "./origin"
import { cookieSecret } from "./session"
import { clientIp, mayMeasure, optsOut, visitorOf } from "./visitor"

/** The steps after the signup, as Meta names them (custom events). */
export type FunnelEvent = "DevicePaired" | "ContactCreated" | "TemplateCreated" | "ScheduleCreated" | "OnboardingQuestion1" | "OnboardingQuestion2" | "OnboardingQuestion3" | "OnboardingQuestionnaire" | "OnboardingGreetingOccasion" | "OnboardingGreetingTemplate" | "OnboardingGreetingContact" | "OnboardingGreetingScheduled" | "OnboardingGreetingGroup" | "OnboardingGreetingGoogle" | "OnboardingGreetingGroups" | "OnboardingTest" | "OnboardingDone"
export type MetaEvent = "PageView" | "CompleteRegistration" | FunnelEvent
const TEST_EVENTS: MetaEvent[] = ["PageView", "CompleteRegistration", "DevicePaired", "ContactCreated", "TemplateCreated", "ScheduleCreated", "OnboardingQuestion1", "OnboardingQuestion2", "OnboardingQuestion3", "OnboardingQuestionnaire", "OnboardingGreetingOccasion", "OnboardingGreetingTemplate", "OnboardingGreetingContact", "OnboardingGreetingScheduled", "OnboardingGreetingGroup", "OnboardingGreetingGoogle", "OnboardingGreetingGroups", "OnboardingTest", "OnboardingDone"]

/** Who an event is about, as Meta's customer information parameters. */
export type Identity = { fbc?: string; external_id?: string; em?: string }

const sha256 = (value: string) => new Bun.CryptoHasher("sha256").update(value).digest("hex")

/** An account: its hashed id, and the ad click that brought it or else its hashed email. Never both. */
export const accountIdentity = (userId: number, email: string, fbc: string | null): Identity => ({
    external_id: sha256(String(userId)),
    ...(fbc ? { fbc } : { em: sha256(email.trim().toLowerCase()) }),
})

const GRAPH = "https://graph.facebook.com/v27.0"
const CLICK_ID = new RegExp(`^[A-Za-z0-9_-]{1,${META_FBCLID_MAX}}$`)
const FBC = /^fb\.1\.\d{13}\.([A-Za-z0-9_-]+)$/
/** The admin's browser keeps the "Test events" code here (signed), so that only its own events are marked as tests. */
const TEST_COOKIE = "meta_test"
/** Separates our nonce from the ad click in the OAuth `state`. */
const STATE_SEPARATOR = "~"

let injected: { fetch: typeof fetch; datasetId: string; token: string } | null = null

/** Test hook: inject a fetch, a dataset and a token (null restores the default). */
export function setMeta(f: typeof fetch | null): void {
    injected = f && { fetch: f, datasetId: "123", token: "meta_test" }
}

/** The dataset and its token, in any environment (the admin's test events), or null while one is missing. */
function credentials() {
    if (injected) return injected
    const token = process.env.META_CAPI_TOKEN
    const { datasetId } = config.meta
    return datasetId && token ? { fetch, datasetId, token } : null
}

/** What real visits are reported with: only in production (or under test). */
const settings = () => (injected || process.env.NODE_ENV === "production" ? credentials() : null)

const clickId = (url: URL | null): string | null => {
    const id = url?.searchParams.get("fbclid")
    return id && CLICK_ID.test(id) ? id : null
}

/**
 * The ad click behind this request, as Meta's `fbc` value (`fb.1.<first seen, ms>.<fbclid>`): from the URL, else from the
 * URL of our own page that led here (the popup sign-in). Null when there is none or this visitor is not reported.
 */
export function adClick(c: Context): string | null {
    if (!settings() || !mayMeasure(c)) return null
    const referrer = URL.parse(c.req.header("referer") ?? "")
    const id = clickId(new URL(c.req.url)) ?? clickId(referrer?.origin === origin(c) ? referrer : null)
    return id && `fb.1.${Date.now()}.${id}`
}

/** The OAuth `state` that brings the ad click back from Google, so that nothing about it is stored in the browser. */
export const stateWithClick = (nonce: string, fbc: string | null): string => (fbc ? `${nonce}${STATE_SEPARATOR}${fbc}` : nonce)

export function splitState(state: string): { nonce: string; fbc: string | null } {
    const [nonce = "", fbc = ""] = state.split(STATE_SEPARATOR)
    const id = FBC.exec(fbc)?.[1]
    return { nonce, fbc: id && CLICK_ID.test(id) ? fbc : null }
}

const event = (name: MetaEvent, path: string, userData: Record<string, string>, at = new Date(), id: string = crypto.randomUUID()) => ({
    event_name: name,
    event_time: Math.floor(at.getTime() / 1000),
    event_id: id,
    action_source: "website",
    event_source_url: `${SITE_ORIGIN}${path}`,
    user_data: userData,
})
const requestEvent = (c: Context, name: MetaEvent, userData: Record<string, string>) => event(name, new URL(c.req.url).pathname, userData)

/** `test`: the code from Events Manager's "Test events" tab, which shows the events there. */
const post = (meta: NonNullable<ReturnType<typeof credentials>>, data: ReturnType<typeof event>[], test: string | null) =>
    meta.fetch(`${GRAPH}/${meta.datasetId}/events`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ access_token: meta.token, data, ...(test && { test_event_code: test }) }),
        signal: AbortSignal.timeout(META_TIMEOUT_MS),
    })

/**
 * Reports one event of this request: about a visitor who came from such a link (`fbc` from `adClick` or `splitState`), or
 * about an account kept by `keepForMeta`. Without either, nothing.
 */
export function trackMeta(c: Context, name: MetaEvent, who: Identity | null): void {
    try {
        const meta = settings()
        const visitor = visitorOf(c)
        if (!meta || !who || !visitor || !mayMeasure(c)) return
        const data = [requestEvent(c, name, { client_ip_address: visitor.ip, client_user_agent: visitor.agent, ...who })]
        const failed = (err: unknown) => reportError("meta capi", err)
        void post(meta, data, testCode(c)).then((res) => { if (!res.ok) failed(new Error(`HTTP ${res.status}`)) }, failed)
    } catch (err) {
        reportError("meta capi", err)
    }
}

/**
 * At signup: keeps what the account's later steps are reported with (job/meta.ts), if it may be reported at all. Returns
 * who the signup is about, or null. Never fails the signup.
 */
export async function keepForMeta(c: Context, userId: number, email: string, fbc: string | null): Promise<Identity | null> {
    try {
        const visitor = visitorOf(c)
        if (!settings() || !visitor || !mayMeasure(c)) return null
        await db.insertInto("meta_users").values({ user_id: userId, fbc, user_agent: visitor.agent }).onConflict((oc) => oc.doNothing()).execute()
        return accountIdentity(userId, email, fbc)
    } catch (err) {
        reportError("meta capi", err)
        return null
    }
}

/** A signed-in visit from Europe or with Global Privacy Control ends the account's reports for good. */
export async function forgetForMeta(c: Context, userId: number): Promise<void> {
    if (!optsOut(c)) return
    // The dashboard opens even if this fails; the next visit tries again.
    await db.deleteFrom("meta_users").where("user_id", "=", userId).execute().catch((err) => reportError("meta capi", err))
}

/** One funnel step of a kept account (job/meta.ts), dated when it happened. False when Meta is off here. */
export async function sendFunnelEvent(name: FunnelEvent, who: { user_id: number; email: string; fbc: string | null; user_agent: string }, at: Date): Promise<boolean> {
    const meta = settings()
    if (!meta) return false
    const data = event(name, "/dash", { client_user_agent: who.user_agent, ...accountIdentity(who.user_id, who.email, who.fbc) }, at, sha256(`${who.user_id}:${name}`))
    const res = await post(meta, [data], null)
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    return true
}

/** Whether funnel events are sent from this process. */
export const metaLive = () => settings() !== null

/** What the admin panel says about this setup and this visit. */
export const metaStatus = (c: Context) => ({ configured: credentials() !== null, live: settings() !== null, reported: mayMeasure(c) })

/** The test code this browser is using, if any. */
export function testCode(c: Context): string | null {
    const cookie = getCookie(c, TEST_COOKIE)
    return (cookie && unsign(cookie, cookieSecret())) || null
}

/** Marks this browser's events as tests for a while, or (null) stops. */
export function setTestCode(c: Context, code: string | null): void {
    if (code === null) deleteCookie(c, TEST_COOKIE, { path: "/" })
    else setCookie(c, TEST_COOKIE, sign(code, cookieSecret()), { httpOnly: true, sameSite: "Lax", secure: process.env.NODE_ENV === "production", path: "/", maxAge: META_TEST_TTL_S })
}

/**
 * The admin's own request as one test event of each kind, with a made-up ad click, and what Meta answered. Sent on their
 * request, so the rules about whom to report do not apply.
 */
export async function sendTestEvents(c: Context, code: string): Promise<{ ok: boolean; message: string }> {
    const meta = credentials()
    if (!meta) return { ok: false, message: "Not configured: set config.meta.datasetId and META_CAPI_TOKEN." }
    const ip = clientIp(c)
    const visitor = { ...(ip && { client_ip_address: ip }), client_user_agent: c.req.header("user-agent") ?? "", fbc: `fb.1.${Date.now()}.admin_test` }
    try {
        const res = await post(meta, TEST_EVENTS.map((name) => requestEvent(c, name, visitor)), code)
        const answer = (await res.json()) as { events_received?: number; error?: { message?: string; error_user_msg?: string } }
        if (res.ok) return { ok: true, message: `Meta received ${answer.events_received ?? 0} events.` }
        return { ok: false, message: `Meta refused (HTTP ${res.status}): ${answer.error?.error_user_msg ?? answer.error?.message ?? "no reason given"}` }
    } catch (err) {
        return { ok: false, message: `Meta did not answer: ${err instanceof Error ? err.message : String(err)}` }
    }
}

/**
 * On a page reached from an ad, adds the click id to the page's links to our own site, so that it is still in the URL when
 * the visitor signs in. Such a page is theirs alone: it must not be cached for others.
 */
export function keepAdClick(c: Context): void {
    const id = clickId(new URL(c.req.url))
    if (!id || !adClick(c)) return
    const links = new HTMLRewriter().on('a[href^="/"]', {
        element(a) {
            const href = a.getAttribute("href")!
            if (href.startsWith("//")) return
            const [path = "", ...fragment] = href.split("#")
            const withClick = `${path}${path.includes("?") ? "&" : "?"}fbclid=${id}`
            a.setAttribute("href", [withClick, ...fragment].join("#"))
        },
    })
    const res = links.transform(c.res)
    c.res = new Response(res.body, res)
    c.res.headers.set("cache-control", "private, max-age=0")
}
