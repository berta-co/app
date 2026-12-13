// What the admin funnel (/admin, src/admin-stats.ts) records about the way to an account: daily visitors and where they
// came from, the source each account started from, and the emails we send with whether a link in them was clicked.
// No cookie: a visitor is a hash of the day's salt, the IP address and the browser type, and the salt is deleted after two
// days. Recording never throws and never delays a page.
import type { Context } from "hono"
import { getCookie } from "hono/cookie"
import { sql } from "kysely"
import { db } from "../db"
import { reportError } from "./discord"
import { VISITS_KEPT_DAYS } from "./limits"
import { SITE_ORIGIN } from "./origin"
import { REF_COOKIE } from "./referrals"
import { visitorOf } from "./visitor"

/** App-level enum stored in `visits.source` and `users.source` (smallint). Never renumber; only append. */
export const Source = { Emails: 1, Ads: 2, Search: 3, Referrals: 4, Social: 5, Direct: 6 } as const

/** App-level enum stored in `email_sends.kind` (smallint). Never renumber; only append. */
export const EmailKind = {
    Welcome: 1, Invite: 2, Questionnaire: 3, Pair: 4, Test: 5, Contacts: 6, Schedule: 7, LoggedOut: 8,
    App: 9, Referral: 10, Survey: 11, Runway: 12, OutOfCredits: 13, PhoneReady: 14,
} as const

const PAID = ["paid", "cpc", "ppc", "ads"]
const SOCIAL_NAME = /^(linkedin|facebook|instagram|youtube|x|twitter|reddit|tiktok|whatsapp|telegram)$/
const SOCIAL_HOST = /(^|\.)(linkedin\.com|lnkd\.in|facebook\.com|instagram\.com|youtube\.com|youtu\.be|x\.com|twitter\.com|t\.co|reddit\.com|tiktok\.com|t\.me|whatsapp\.com)$|^com\.linkedin\./
const SEARCH = /^((www|search)\.)?(google|bing|duckduckgo|yahoo|yandex|ecosia|baidu|brave)(\.[a-z]+)+$|googlequicksearchbox|^(google|bing|duckduckgo)$/

/** Where this request came from, by its address, referring page and referral cookie. */
export function sourceOf(c: Context): number {
    const url = new URL(c.req.url)
    const q = (name: string) => url.searchParams.get(name)?.toLowerCase() ?? ""
    const name = q("utm_source")
    const medium = q("utm_medium")
    const referrer = URL.parse(c.req.header("referer") ?? "")?.hostname ?? ""
    const host = referrer === new URL(SITE_ORIGIN).hostname ? "" : referrer
    if (q("em") || name === "email") return Source.Emails
    if (getCookie(c, REF_COOKIE)) return Source.Referrals
    if (q("gclid") || PAID.includes(medium)) return Source.Ads
    if (medium === "social" || SOCIAL_NAME.test(name)) return Source.Social
    if (q("fbclid")) return Source.Ads
    if (SEARCH.test(host) || SEARCH.test(name)) return Source.Search
    if (SOCIAL_HOST.test(host)) return Source.Social
    return host || name ? Source.Referrals : Source.Direct
}

const DAY_MS = 86_400_000
/** The UTC day, `daysAgo` back, as `YYYY-MM-DD`. */
export const utcDay = (daysAgo = 0, now = new Date()) => new Date(now.getTime() - daysAgo * DAY_MS).toISOString().slice(0, 10)

const salts = new Map<string, string>()

/** The salt of `day`, made on its first visit (which also drops salts and visits that are too old). */
async function saltOf(day: string): Promise<string> {
    const cached = salts.get(day)
    if (cached) return cached
    const made = await db.insertInto("visit_salts").values({ day, salt: crypto.randomUUID() }).onConflict((oc) => oc.doNothing()).executeTakeFirst()
    if (Number(made.numInsertedOrUpdatedRows ?? 0) > 0) {
        await db.deleteFrom("visit_salts").where("day", "<", utcDay(1)).execute()
        await db.deleteFrom("visits").where("day", "<", utcDay(VISITS_KEPT_DAYS)).execute()
    }
    const { salt } = await db.selectFrom("visit_salts").select("salt").where("day", "=", day).executeTakeFirstOrThrow()
    salts.clear()
    salts.set(day, salt)
    return salt
}

const hash = (salt: string, { ip, agent }: { ip: string; agent: string }) => new Bun.CryptoHasher("sha256").update(`${salt}\n${ip}\n${agent}`).digest("hex")

const pending = new Set<Promise<unknown>>()
/** Tests: every recording started so far is written. */
export const funnelSettled = async () => void (await Promise.all(pending))

function background(what: string, work: () => Promise<unknown>): void {
    const done: Promise<unknown> = work().catch((e) => reportError(what, e)).finally(() => pending.delete(done))
    pending.add(done)
}

/** Counts this visitor today. The day's first request says the source; `signin` marks a click on sign in. */
export function recordVisit(c: Context, signin = false): void {
    const visitor = visitorOf(c)
    if (!visitor) return
    const source = sourceOf(c)
    background("visit", async () => {
        const day = utcDay()
        await db
            .insertInto("visits")
            .values({ day, visitor: hash(await saltOf(day), visitor), source, signin })
            .onConflict((oc) => oc.columns(["day", "visitor"]).doUpdateSet({ signin: sql<boolean>`visits.signin or excluded.signin` }))
            .execute()
    })
}

/** A new account's source: that of its visitor's first request today (or yesterday), else what signup itself tells. */
export async function saveAccountSource(c: Context, userId: number, fromAd: boolean): Promise<void> {
    await funnelSettled()
    const visitor = visitorOf(c)
    let source: number | null = null
    for (const day of visitor ? [utcDay(), utcDay(1)] : []) {
        const salt = await db.selectFrom("visit_salts").select("salt").where("day", "=", day).executeTakeFirst()
        if (!salt) continue
        const visit = await db.selectFrom("visits").select("source").where("day", "=", day).where("visitor", "=", hash(salt.salt, visitor!)).executeTakeFirst()
        if (visit) {
            source = visit.source
            break
        }
    }
    source ??= fromAd ? Source.Ads : getCookie(c, REF_COOKIE) ? Source.Referrals : null
    if (source !== null) await db.updateTable("users").set({ source }).where("user_id", "=", userId).execute()
}

const LINK = `${SITE_ORIGIN}/`
/** A link to our site, except the opt-out one. */
const tracked = (url: string) => url.startsWith(LINK) && !url.startsWith(`${LINK}unsubscribe/`)

function withToken(url: string, token: string, and: string): string {
    const [base, ...hashPart] = url.split("#")
    return [`${base}${base!.includes("?") ? and : "?"}em=${token}`, ...hashPart].join("#")
}

/** The email with `em=<token>` on its links to our site, so that a click can be counted. Log it with logEmail once sent. */
export function tagEmail<T extends { text: string; html?: string }>(email: T): { email: T; token: string } {
    const token = crypto.randomUUID()
    const text = email.text.replace(/https:\/\/\S+/g, (url) => (tracked(url) ? withToken(url, token, "&") : url))
    const html = email.html?.replace(/href="([^"]+)"/g, (all, url: string) => (tracked(url) ? `href="${withToken(url, token, "&amp;")}"` : all))
    return { email: { ...email, text, ...(html !== undefined && { html }) }, token }
}

/** Records a sent email. Never throws: the email is gone, and must not be sent again because of this. */
export async function logEmail(userId: number, kind: number, token: string, at = new Date()): Promise<void> {
    try {
        await db.insertInto("email_sends").values({ token, user_id: userId, kind, sent_at: at }).execute()
    } catch (e) {
        reportError("email log", e)
    }
}

/** A request for a link of one of our emails: the first click is kept, and the visitor is counted as coming from email. */
export function recordEmailClick(c: Context): void {
    const token = c.req.query("em") ?? ""
    if (!/^[0-9a-f-]{36}$/.test(token) || !visitorOf(c)) return
    recordVisit(c)
    background("email click", () => db.updateTable("email_sends").set({ clicked_at: new Date() }).where("token", "=", token).where("clicked_at", "is", null).execute())
}
