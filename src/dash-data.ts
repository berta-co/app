// JSON data for the dashboard's web-only stores (apps, credits, credit packs, limits) and, below, the device and app writes.
// Cookie auth only (mounted under /dash, behind the session check in src/dash.tsx); none of this is in the API or MCP.
import { Hono } from "hono"
import { getCookie } from "hono/cookie"
import { z } from "zod"
import { creditSourceName, db } from "../db"
import { addDevice, addDeviceInput as deviceName, detectTimezone, setTimezoneInput } from "./api"
import { noteChanged } from "./changes"
import { hasFooter, withFooter } from "./footer"
import { LANG_COOKIE, langs, pickLang } from "./i18n/langs"
import { mediaKey } from "./media"
import { renderTemplate, usesName } from "./template"
import { BillingError, confirmCheckout, createCheckout, dodoMode, isSku } from "./billing"
import { getUsage, LimitError } from "./quota"
import { origin } from "./origin"
import { getRunway } from "./runway"
import { notifyUser } from "./push"
import { WorkerError, sendTest } from "./worker-client"
import { CONTACT_NAME_MAX, CREDIT_PACKS_LISTED } from "./limits"

type Env = { Variables: { user_id: number } }

const contactName = z.string().trim().max(CONTACT_NAME_MAX).default("")
const templateTest = z.object({ device_id: z.number().int().positive(), first_name: contactName, last_name: contactName })
const invalid = { error: "invalid" } as const
const notFound = { error: "not_found" } as const
const parseId = (v: string): number | null => (/^\d+$/.test(v) && Number.isSafeInteger(Number(v)) ? Number(v) : null)

/** Has the worker send a test message; null when sent, else the route's error. */
async function testSend(input: Parameters<typeof sendTest>[0]): Promise<{ error: string; status: 409 | 429 | 502 } | null> {
    try {
        await sendTest(input)
        return null
    } catch (e) {
        const code = e instanceof WorkerError ? e.code : null
        if (code === "too_soon") return { error: "too_soon", status: 429 }
        console.error("test message:", e)
        if (code === "device_unpaired") return { error: "device_not_paired", status: 409 }
        return { error: "send_failed", status: 502 }
    }
}

/** OAuth apps (MCP clients) connected to the user, oldest first. */
export async function getApps(userId: number): Promise<{ client_id: string; client_name: string; since: string }[]> {
    const rows = await db
        .selectFrom("oauth_tokens")
        .innerJoin("oauth_clients", "oauth_clients.client_id", "oauth_tokens.client_id")
        .select(["oauth_clients.client_id", "oauth_clients.client_name"])
        .select((eb) => eb.fn.min("oauth_tokens.created_at").as("since"))
        .where("oauth_tokens.user_id", "=", userId)
        .groupBy(["oauth_clients.client_id", "oauth_clients.client_name"])
        .orderBy("since")
        .execute()
    return rows.map((r) => ({ client_id: r.client_id, client_name: r.client_name, since: new Date(r.since as Date | string).toISOString() }))
}

/** Credits, the runway estimate (messages sent in the last 30 days and the days until the balance runs out at that pace, null: no estimate) and whether sent messages get the footer. */
export async function getCreditsView(userId: number): Promise<{ balance: number; granted: number; low: boolean; sent_30d: number; days_left: number | null; footer: boolean }> {
    const [{ credits }, { sent_30d, days_left }, footer] = await Promise.all([getUsage(userId), getRunway(userId), hasFooter(userId)])
    return { balance: credits.balance, granted: credits.granted, low: credits.low, sent_30d, days_left, footer }
}

/** The last 20 credit grants (purchases, gifts, free credits, refunds as negatives), newest first. */
export async function getCreditPacks(userId: number): Promise<{ credits: number; source: string; note: string | null; created_at: string }[]> {
    const rows = await db
        .selectFrom("credit_packs")
        .select(["credits", "source", "note", "created_at"])
        .where("user_id", "=", userId)
        .orderBy("created_at", "desc")
        .orderBy("credit_pack_id", "desc")
        .limit(CREDIT_PACKS_LISTED)
        .execute()
    return rows.map((p) => ({ credits: p.credits, source: creditSourceName(p.source), note: p.note, created_at: new Date(p.created_at as Date | string).toISOString() }))
}

export type LimitsView = { max_contacts: number; max_groups: number; bought_groups: number; max_templates: number; max_schedules: number; bought_contacts: number; bought_templates: number; bought_schedules: number; max_devices: number; bought_devices: number; max_daily_messages: number; bought_daily_messages: number; sent_24h: number }

/** Per-resource limits and how much of each was bought (what the UI shows as "N included + M bought"). Used counts derive on the client, except the messages sent in the last 24 hours. */
export async function getLimitsView(userId: number): Promise<LimitsView> {
    const u = await getUsage(userId)
    return {
        max_contacts: u.contacts.limit,
        max_groups: u.groups.limit,
        max_templates: u.templates.limit,
        max_schedules: u.schedules.limit,
        bought_contacts: u.contacts.purchased,
        bought_groups: u.groups.purchased,
        bought_templates: u.templates.purchased,
        bought_schedules: u.schedules.purchased,
        max_devices: u.devices.limit,
        bought_devices: u.devices.purchased,
        max_daily_messages: u.daily_messages.limit,
        bought_daily_messages: u.daily_messages.purchased,
        sent_24h: u.daily_messages.used,
    }
}

export const dashData = new Hono<Env>()
    .get("/apps", async (c) => c.json(await getApps(c.get("user_id"))))
    .get("/credits", async (c) => c.json(await getCreditsView(c.get("user_id"))))
    .get("/credit-packs", async (c) => c.json(await getCreditPacks(c.get("user_id"))))
    .get("/limits", async (c) => c.json(await getLimitsView(c.get("user_id"))))
    // Web-only: the browser's zone, saved if the user never set one.
    .post("/timezone", async (c) => {
        const body = setTimezoneInput.safeParse(await c.req.json().catch(() => undefined))
        if (!body.success) return c.json(invalid, 400)
        return c.json(await detectTimezone(c.get("user_id"), body.data))
    })
    // An imported group's picture: the user's own rows only. The URL carries a version (?v=), so it can be kept for good.
    .get("/groups/:id/icon", async (c) => {
        const id = parseId(c.req.param("id"))
        const row = id === null ? undefined : await db.selectFrom("groups").select("icon").where("group_id", "=", id).where("user_id", "=", c.get("user_id")).executeTakeFirst()
        if (!row?.icon) return c.json(notFound, 404)
        return c.body(new Uint8Array(row.icon), 200, { "Content-Type": "image/avif", "Cache-Control": "private, max-age=31536000, immutable" })
    })
    // Add a device: it only creates the (unpaired) row; pairing is a separate step (the QR WebSocket).
    .post("/devices", async (c) => {
        const body = deviceName.safeParse(await c.req.json().catch(() => undefined))
        if (!body.success) return c.json(invalid, 400)
        try {
            return c.json(await addDevice(c.get("user_id"), body.data), 201)
        } catch (e) {
            if (!(e instanceof LimitError)) throw e
            return c.json({ error: "limit", resource: e.resource, limit: e.limit }, 429)
        }
    })
    .put("/devices/:id", async (c) => {
        const id = parseId(c.req.param("id"))
        if (id === null) return c.json(notFound, 404)
        const body = deviceName.safeParse(await c.req.json().catch(() => undefined))
        if (!body.success) return c.json(invalid, 400)
        const user_id = c.get("user_id")
        const row = await db.updateTable("devices").set({ name: body.data.name }).where("device_id", "=", id).where("user_id", "=", user_id).returning(["device_id", "name"]).executeTakeFirst()
        if (!row) return c.json(notFound, 404)
        void notifyUser(user_id, ["devices", "groups", "schedules"]) // groups and schedules show the device name
        return c.json(row)
    })
    // Cascades to the device's schedules and runs, one-time ones too (their results stay), and its signal keys.
    .delete("/devices/:id", async (c) => {
        const id = parseId(c.req.param("id"))
        if (id === null) return c.json(notFound, 404)
        const user_id = c.get("user_id")
        const res = await db.deleteFrom("devices").where("device_id", "=", id).where("user_id", "=", user_id).executeTakeFirst()
        if (Number(res.numDeletedRows) === 0) return c.json(notFound, 404)
        void notifyUser(user_id, ["devices", "groups", "schedules"])
        return c.json({ deleted: true as const })
    })
    // Web-only: sends an informative test message from the device to its own number (through the worker, not the queue: no schedule, run or credit).
    .post("/devices/:id/test", async (c) => {
        const id = parseId(c.req.param("id"))
        if (id === null) return c.json(notFound, 404)
        const device = await db.selectFrom("devices").select(["name", "phone_number", "paired"]).where("device_id", "=", id).where("user_id", "=", c.get("user_id")).executeTakeFirst()
        if (!device) return c.json(notFound, 404)
        if (!device.paired || !device.phone_number) return c.json({ error: "device_not_paired" }, 409)
        const message = langs[pickLang(getCookie(c, LANG_COOKIE), c.req.header("accept-language"))].dash.devices.testMessage(device.name)
        const failed = await testSend({ device_id: id, to: device.phone_number, message })
        return failed ? c.json({ error: failed.error }, failed.status) : c.json({ ok: true as const })
    })
    // Web-only: a template, filled with the given name, sent from a device to its own number, as a recipient would get it
    // (image and footer, no removal link: that belongs to a schedule). A test like the one above: nothing is recorded.
    .post("/templates/:id/test", async (c) => {
        const id = parseId(c.req.param("id"))
        if (id === null) return c.json(notFound, 404)
        const input = templateTest.safeParse(await c.req.json().catch(() => null))
        if (!input.success) return c.json(invalid, 400)
        const { device_id, ...name } = input.data
        const user_id = c.get("user_id")
        const [template, device] = await Promise.all([
            db
                .selectFrom("templates")
                .leftJoin("media", (j) => j.onRef("media.user_id", "=", "templates.user_id").onRef("media.template_id", "=", "templates.template_id"))
                .select(["templates.body", "media.hash", "media.type"])
                .where("templates.user_id", "=", user_id)
                .where("templates.template_id", "=", id)
                .executeTakeFirst(),
            db.selectFrom("devices").select(["phone_number", "paired"]).where("device_id", "=", device_id).where("user_id", "=", user_id).executeTakeFirst(),
        ])
        if (!template || !device) return c.json(notFound, 404)
        if (!device.paired || !device.phone_number) return c.json({ error: "device_not_paired" }, 409)
        if (usesName(template.body) && !name.first_name) return c.json(invalid, 400)
        const text = renderTemplate(template.body, name)
        if (!text.trim()) return c.json({ error: "empty" }, 400)
        const media = template.hash && template.type ? mediaKey({ hash: template.hash, type: template.type }) : undefined
        const failed = await testSend({ device_id, to: device.phone_number, message: withFooter(text, await hasFooter(user_id)), media })
        return failed ? c.json({ error: failed.error }, failed.status) : c.json({ ok: true as const })
    })
    // Web-only: disconnecting an OAuth app is deliberately not part of the API or MCP.
    .delete("/apps/:client_id", async (c) => {
        const user_id = c.get("user_id")
        const res = await db.deleteFrom("oauth_tokens").where("user_id", "=", user_id).where("client_id", "=", c.req.param("client_id")).executeTakeFirst()
        if (Number(res.numDeletedRows) === 0) return c.json(notFound, 404)
        void notifyUser(user_id, "apps")
        return c.json({ deleted: true as const })
    })
    // In-app purchase: creates a Dodo checkout session; the page opens it in the checkout overlay.
    .post("/checkout/:sku", async (c) => {
        const sku = c.req.param("sku")
        if (!isSku(sku)) return c.json(notFound, 404)
        try {
            return c.json({ ...(await createCheckout(c.get("user_id"), sku, `${origin(c)}/dash#usage`)), mode: dodoMode() })
        } catch (e) {
            if (!(e instanceof BillingError)) throw e
            console.error("checkout:", e.message)
            return c.json({ error: "checkout_unavailable" }, 502)
        }
    })
    // After the overlay closes: fulfils the session if Dodo says it was paid (the webhook is the other, idempotent path).
    .post("/checkout-confirm", async (c) => {
        const body = (await c.req.json().catch(() => null)) as { session_id?: unknown } | null
        if (typeof body?.session_id !== "string") return c.json(invalid, 400)
        try {
            const user_id = c.get("user_id")
            const result = await confirmCheckout(user_id, body.session_id)
            // Listed even when the webhook fulfilled it first (that push had no tab): everything a purchase can change.
            if (result.status === "paid") noteChanged(user_id, ["credits", "credit_packs", "limits", "schedules"])
            return c.json(result)
        } catch (e) {
            if (!(e instanceof BillingError)) throw e
            console.error("checkout confirm:", e.message)
            return c.json({ error: "confirm_failed" }, 502)
        }
    })

export type DashApi = typeof dashData
