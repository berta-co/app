// Dodo Payments: hosted checkout for credit packs and lifetime tier upgrades, and the webhook that fulfils them.
// Dodo is the merchant of record. Fulfilment is idempotent by payment id (payments.payment_id).
import { createHmac, timingSafeEqual } from "node:crypto"
import { sql } from "kysely"
import { config } from "../config"
import { CreditSource, db } from "../db"
import { rearmCreditEmails } from "./credits"
import { ADDON } from "./limits"
import type { Resource } from "./quota"
import { notifyUser } from "./push"
import type { StoreName } from "./store-names"

/** Live mode only in production with DODO_ENV=live; everywhere else (dev, tests) Dodo test mode. */
export const live = () => process.env.NODE_ENV === "production" && process.env.DODO_ENV === "live"
export const dodoMode = () => (live() ? "live" : "test")
/** DODO_API_KEY_TEST in dev and tests, DODO_API_KEY_LIVE only in live mode. */
const apiKey = () => (live() ? process.env.DODO_API_KEY_LIVE : process.env.DODO_API_KEY_TEST)
const baseUrl = () => (live() ? "https://live.dodopayments.com" : "https://test.dodopayments.com")
const products = () => (live() ? config.dodo.products.live : config.dodo.products.test)
/** Product ids of the previous Dodo business: still recognised in webhooks (late refunds), never used for new checkouts. */
const legacyProducts = () => (live() ? config.dodo.legacyProducts.live : config.dodo.legacyProducts.test)

export type Sku = "credits_100" | "credits_350" | "credits_1000" | "contacts_50" | "groups_5" | "templates_5" | "schedules_50" | "devices_1" | "daily_messages_20"

/** What each product grants. Prices live on the Dodo products (credit packs: $19 / $49 / $99; add-ons: ADDON.priceUsd). */
export const PACKS = [
    { sku: "credits_100", credits: 100, priceUsd: 19 },
    { sku: "credits_350", credits: 350, priceUsd: 49 },
    { sku: "credits_1000", credits: 1000, priceUsd: 99 },
] as const

/** One-time limit add-ons: +ADDON[resource] of one limit per payment, repeatable. */
export const ADDONS = [
    { sku: "contacts_50", resource: "contacts", amount: ADDON.contacts },
    { sku: "groups_5", resource: "groups", amount: ADDON.groups },
    { sku: "templates_5", resource: "templates", amount: ADDON.templates },
    { sku: "schedules_50", resource: "schedules", amount: ADDON.schedules },
    { sku: "devices_1", resource: "devices", amount: ADDON.devices },
    { sku: "daily_messages_20", resource: "daily_messages", amount: ADDON.daily_messages },
] as const

type Grant = { credits: number } | { resource: Resource; amount: number }
const grants = (sku: string): Grant | null => {
    const pack = PACKS.find((p) => p.sku === sku)
    if (pack) return { credits: pack.credits }
    const addon = ADDONS.find((a) => a.sku === sku)
    return addon ? { resource: addon.resource, amount: addon.amount } : null
}

export const isSku = (v: string): v is Sku => grants(v) !== null

export class BillingError extends Error {}

/** Creates a checkout session (opened in the in-app overlay). */
export async function createCheckout(userId: number, sku: string, returnUrl: string): Promise<{ session_id: string; checkout_url: string }> {
    if (!grants(sku)) throw new BillingError("unknown product")
    const user = await db.selectFrom("users").select("email").where("user_id", "=", userId).executeTakeFirstOrThrow()
    const product_id = products()[sku]
    const key = apiKey()
    if (!product_id || !key) throw new BillingError("billing is not configured")

    const res = await fetch(`${baseUrl()}/checkouts`, {
        method: "POST",
        headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
        body: JSON.stringify({ product_cart: [{ product_id, quantity: 1 }], customer: { email: user.email }, return_url: returnUrl, metadata: { user_id: String(userId), sku } }),
    })
    const body = (await res.json().catch(() => ({}))) as { session_id?: string; checkout_url?: string; message?: string }
    if (!res.ok || !body.checkout_url || !body.session_id) throw new BillingError(`checkout failed (${res.status}): ${body.message ?? "unknown error"}`)
    return { session_id: body.session_id, checkout_url: body.checkout_url }
}

const dodoGet = async <T>(path: string): Promise<T> => {
    const key = apiKey()
    if (!key) throw new BillingError("billing is not configured")
    const res = await fetch(`${baseUrl()}${path}`, { headers: { Authorization: `Bearer ${key}` } })
    if (!res.ok) throw new BillingError(`Dodo ${path} failed (${res.status})`)
    return (await res.json()) as T
}

/**
 * After the in-app checkout closes: asks Dodo whether the session was paid and, if so, fulfils it right away (the same
 * idempotent path as the webhook, so whichever arrives first wins and the other is a no-op). Never trusts the browser:
 * the payment is read from Dodo and must belong to this user.
 */
export async function confirmCheckout(userId: number, sessionId: string): Promise<{ status: "paid" | "pending" }> {
    if (!/^cks_[A-Za-z0-9]+$/.test(sessionId)) throw new BillingError("bad session id")
    const session = await dodoGet<{ payment_id?: string | null; payment_status?: string | null }>(`/checkouts/${sessionId}`)
    if (!session.payment_id || session.payment_status !== "succeeded") return { status: "pending" }
    const payment = await dodoGet<{ payment_id: string; status?: string; metadata?: Record<string, string>; product_cart?: { product_id?: string }[] }>(`/payments/${session.payment_id}`)
    if (payment.status !== "succeeded") return { status: "pending" }
    if (payment.metadata?.user_id !== String(userId)) throw new BillingError("payment belongs to another account")
    await handleDodoEvent({ type: "payment.succeeded", data: payment })
    return { status: "paid" }
}

// ---------------------------------------------------------------------------
// Webhook (Standard Webhooks signatures)
// ---------------------------------------------------------------------------

/** Verifies webhook-id / webhook-timestamp / webhook-signature ("v1,<base64 hmac-sha256 of `id.timestamp.body`>"). */
export function verifyWebhook(headers: { id?: string | null; timestamp?: string | null; signature?: string | null }, body: string, secret: string, now = Date.now()): boolean {
    const { id, timestamp, signature } = headers
    if (!id || !timestamp || !signature) return false
    const ts = Number(timestamp)
    if (!Number.isFinite(ts) || Math.abs(now / 1000 - ts) > 5 * 60) return false
    const key = Buffer.from(secret.replace(/^whsec_/, ""), "base64")
    const expected = createHmac("sha256", key).update(`${id}.${timestamp}.${body}`).digest()
    return signature.split(" ").some((part) => {
        const [version, sig] = part.split(",")
        if (version !== "v1" || !sig) return false
        const given = Buffer.from(sig, "base64")
        return given.length === expected.length && timingSafeEqual(given, expected)
    })
}

/** DODO_WEBHOOK_SECRET holds one signing secret per webhook endpoint, comma-separated (old and new business during a migration). */
export const verifyWebhookAny = (headers: Parameters<typeof verifyWebhook>[0], body: string, secrets: string, now = Date.now()): boolean =>
    secrets.split(",").map((x) => x.trim()).filter(Boolean).some((secret) => verifyWebhook(headers, body, secret, now))

type DodoEvent = {
    type?: string
    data?: { payment_id?: string; metadata?: Record<string, string>; product_cart?: { product_id?: string }[] }
}

/** The sku (and product id) of the first cart item we sell. */
const skuOf = (cart: { product_id?: string }[] | undefined) => {
    for (const item of cart ?? []) {
        const sku = [...Object.entries(products()), ...Object.entries(legacyProducts())].find(([, id]) => id === item.product_id)?.[0]
        if (sku && item.product_id) return { sku, product_id: item.product_id }
    }
    return null
}

/** Applies a Dodo event. Idempotent: replays of the same payment change nothing. Unknown events are ignored. */
export async function handleDodoEvent(event: DodoEvent): Promise<"fulfilled" | "refunded" | "ignored"> {
    const paymentId = event.data?.payment_id
    if (!paymentId) return "ignored"

    if (event.type === "payment.succeeded") {
        const userId = Number(event.data?.metadata?.user_id)
        const item = skuOf(event.data?.product_cart)
        const g = item && grants(item.sku)
        if (!item || !g || !Number.isSafeInteger(userId)) return "ignored"
        const fulfilled = await db.transaction().execute(async (trx) => {
            const inserted = await trx
                .insertInto("payments")
                .values({ payment_id: paymentId, user_id: userId, product_id: item.product_id })
                .onConflict((oc) => oc.column("payment_id").doNothing())
                .returning("payment_id")
                .executeTakeFirst()
            if (!inserted) return false
            if ("credits" in g) await trx.insertInto("credit_packs").values({ user_id: userId, credits: g.credits, source: CreditSource.purchase, payment_id: paymentId }).execute()
            else await trx.insertInto("limit_purchases").values({ user_id: userId, resource: g.resource, amount: g.amount, payment_id: paymentId }).execute()
            return true
        })
        if (fulfilled && "credits" in g) await rearmCreditEmails(userId)
        // Any purchase also removes the message footer (the dashboard notice and the previews).
        if (fulfilled) void notifyUser(userId, "credits" in g ? ["credits", "credit_packs", "schedules"] : ["limits", "credits", "schedules"])
        return fulfilled ? "fulfilled" : "ignored"
    }

    if (event.type === "refund.succeeded") {
        let refundedUser: number | undefined
        const stores: StoreName[] = []
        const outcome = await db.transaction().execute(async (trx) => {
            const p = await trx.selectFrom("payments").select("user_id").where("payment_id", "=", paymentId).executeTakeFirst()
            if (!p) return "ignored" as const
            const first = await trx.insertInto("refunds").values({ payment_id: paymentId }).onConflict((oc) => oc.column("payment_id").doNothing()).returning("payment_id").executeTakeFirst()
            if (!first) return "ignored" as const
            const pack = await trx.selectFrom("credit_packs").select("credits").where("payment_id", "=", paymentId).where("source", "=", CreditSource.purchase).executeTakeFirst()
            if (pack) stores.push("credits", "credit_packs")
            if (pack) await trx.insertInto("credit_packs").values({ user_id: p.user_id, credits: -pack.credits, source: CreditSource.refund, payment_id: paymentId }).execute()
            // A refunded add-on gives its limit back (existing rows over the new limit are kept, only adding is blocked).
            const addon = await trx.deleteFrom("limit_purchases").where("payment_id", "=", paymentId).executeTakeFirst()
            if (Number(addon.numDeletedRows) > 0) stores.push("limits")
            refundedUser = p.user_id
            return "refunded" as const
        })
        // A refund may bring the message footer back.
        if (refundedUser !== undefined) void notifyUser(refundedUser, [...new Set<StoreName>([...stores, "credits", "schedules"])])
        return outcome
    }
    return "ignored"
}
