import { notifyDiscord } from "./discord"
// JSON data for the dashboard's web-only stores (apps, credits, credit packs, limits) and, below, the device and app writes.
// Cookie auth only (mounted under /dash, behind the session check in src/dash.tsx); none of this is in the API or MCP.
import { Hono, type Context } from "hono"
import { getCookie } from "hono/cookie"
import { z } from "zod"
import { creditSourceName, db } from "../db"
import { addContact, addDevice, addDeviceInput as deviceName, DuplicatePhoneError, detectTimezone, getPairingStatus, NotFoundError, pairDevice, PairingError, phoneSchema, setTimezoneInput, ValidationError, WhatsAppUnavailableError, addGroup, getGroups, TooSoonError, DeviceNotPairedError } from "./api"
import { noteChanged } from "./changes"
import { hasFooter, withFooter } from "./footer"
import { LANG_COOKIE, langs, pickLang } from "./i18n/langs"
import { mediaKey } from "./media"
import { renderTemplate, usesName } from "./template"
import { BillingError, confirmCheckout, createCheckout, dodoMode, isSku } from "./billing"
import { assertCanAdd, getUsage, LimitError, lockLimits } from "./quota"
import { origin } from "./origin"
import { getRunway } from "./runway"
import { notifyUser } from "./push"
import type { Lang } from "./i18n"
import type { OnboardingStepName } from "./onboarding"
import { chooseDesign, chooseOccasion, getGreeting, scheduleGreeting, suggestedOccasion, greetingDevice, leaveForGoogle } from "./greetings"
import { askedQuestions } from "./asked-questions"
import { WorkerError, sendTest } from "./worker-client"
import { CONTACT_NAME_MAX, CREDIT_PACKS_LISTED, ONBOARDING_SKIP_AFTER_FAILURE_MS, BATCH_MAX } from "./limits"
import { currentStepDetail, OnboardingStep, PAIR_ERRORS, PAIR_EVENTS, onboardingSurvey, recordStep } from "./onboarding"
import { track } from "./posthog"
import { answeredQuestions, savePairSkipReason, saveAnswer } from "./onboarding-answers"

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

/** Sends a device's test message to its own number: null when sent, else the route's error. Shared by the Devices tab and onboarding. */
async function sendDeviceTest(userId: number, deviceId: number, lang: Lang): Promise<{ error: string; status: 404 | 409 | 429 | 502 } | null> {
    const device = await db.selectFrom("devices").select(["name", "phone_number", "paired"]).where("device_id", "=", deviceId).where("user_id", "=", userId).executeTakeFirst()
    if (!device) return { ...notFound, status: 404 }
    if (!device.paired || !device.phone_number) return { error: "device_not_paired", status: 409 }
    return testSend({ device_id: deviceId, to: device.phone_number, message: langs[lang].dash.devices.testMessage(device.name) })
}

/** The route error of a failed code pairing request: the codes the pairing UI needs (what the worker can say, and no more). */
function pairingFailure(e: unknown): { error: string; status: 400 | 404 | 409 | 429 | 502 | 503 } {
    if (e instanceof NotFoundError) return { ...notFound, status: 404 }
    if (e instanceof ValidationError) return { ...invalid, status: 400 }
    if (e instanceof PairingError) {
        if (e.code === "already_paired") return { error: "already_paired", status: 409 }
        if (e.code === "number_limit" || e.code === "rate") return { error: "rate", status: 429 }
        if (e.code === "busy") return { error: "busy", status: 429 }
        if (e.code === "full") return { error: "full", status: 503 }
        if (e.code === "pairing_failed") return { error: "pairing_failed", status: 502 }
        if (e.code === "") return { error: "terms", status: 409 } // the terms are not accepted (the one PairingError without a code)
    }
    if (!(e instanceof WhatsAppUnavailableError)) console.error("pairing:", e)
    return { error: "unavailable", status: 502 }
}

const pairEvent = z.object({ event: z.enum(["continued", "asked", "shown", "failed"]), mode: z.enum(["code", "qr"]), error: z.enum(PAIR_ERRORS).optional() })

/** When each user's last onboarding test message failed (ms): only then may the step be skipped. In memory: a restart just hides the skip until the next failure. */
const testFailures = new Map<number, number>()

/** `pair_skipped`: the user already skipped pairing once, so the pair step has no Skip button and says why pairing is a must. */
export type OnboardingView = { step: OnboardingStepName; device_id: number | null; phone: string | null; pair_skipped: boolean }

/** Where the user is in onboarding, with their first device (a paired one preferred). */
export async function getOnboarding(userId: number): Promise<OnboardingView> {
    return (await getOnboardingDetail(userId)).view
}

/** `getOnboarding`, plus whether this call recorded the pairing or the end for the first time (reported by `reportOnboarding`). */
export async function getOnboardingDetail(userId: number): Promise<{ view: OnboardingView; newlyPaired: boolean; newlyDone: boolean }> {
    const [{ step, newlyPaired, newlyDone, pairSkipped }, device] = await Promise.all([
        currentStepDetail(userId),
        db.selectFrom("devices").select(["device_id", "phone_number"]).where("user_id", "=", userId).orderBy("paired", "desc").orderBy("device_id").limit(1).executeTakeFirst(),
    ])
    return { view: { step, device_id: device?.device_id ?? null, phone: device?.phone_number ?? null, pair_skipped: pairSkipped }, newlyPaired, newlyDone }
}

/** The greeting step's interactions for PostHog: what was chosen (ids), never a contact or a text. */
function reportGreeting(c: Context, step: string, extra: Record<string, string> = {}): void {
    track(c, "onboarding_step", { step, ...extra, lang: pickLang(getCookie(c, LANG_COOKIE), c.req.header("accept-language")) })
}

type OnboardingReport = "questionnaire" | "questionnaire_skipped" | "pair_skipped" | "pair_skip_reason" | "test" | "test_skipped" | "greeting_skipped"

/** Tells PostHog about onboarding progress made by this request (no account data: the step and the language only). Steps are sent only when newly recorded. */
export function reportOnboarding(c: Context, news: { newlyPaired?: boolean; newlyDone?: boolean; step?: OnboardingReport }): void {
    const lang = pickLang(getCookie(c, LANG_COOKIE), c.req.header("accept-language"))
    if (news.newlyPaired) track(c, "onboarding_step", { step: "pair", lang })
    if (news.step) track(c, "onboarding_step", { step: news.step, lang })
    if (news.newlyDone) track(c, "onboarding_done", { lang })
}

/** The step after a write: reports the pairing and the end if this call was the first to see them. */
async function stepAfter(c: Context, userId: number, step?: OnboardingReport, written = true) {
    const { step: now, newlyPaired, newlyDone } = await currentStepDetail(userId)
    reportOnboarding(c, { newlyPaired, newlyDone, step: written ? step : undefined })
    return now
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
        void notifyUser(user_id, ["devices", "groups", "schedules", "onboarding"]) // onboarding: with no paired device the user is back at pairing
        return c.json({ deleted: true as const })
    })
    .get("/onboarding", async (c) => {
        const { view, newlyPaired, newlyDone } = await getOnboardingDetail(c.get("user_id"))
        reportOnboarding(c, { newlyPaired, newlyDone })
        return c.json(view)
    })
    // Web-only: the user's first device, created unpaired when they have none, so the onboarding can show its QR code.
    .post("/onboarding/device", async (c) => {
        const user_id = c.get("user_id")
        const name = langs[pickLang(getCookie(c, LANG_COOKIE), c.req.header("accept-language"))].dash.onboarding.deviceName
        // Look and insert under the limits lock, so parallel calls (two tabs) end with one device; the limit still applies.
        const { device_id, created } = await db.transaction().execute(async (trx) => {
            await lockLimits(user_id, trx)
            const existing = await trx.selectFrom("devices").select("device_id").where("user_id", "=", user_id).orderBy("paired", "desc").orderBy("device_id").limit(1).executeTakeFirst()
            if (existing) return { device_id: existing.device_id, created: false }
            await assertCanAdd(user_id, "devices", 1, trx)
            const row = await trx.insertInto("devices").values({ user_id, name }).returning("device_id").executeTakeFirstOrThrow()
            return { device_id: row.device_id, created: true }
        })
        if (!created) return c.json({ device_id })
        void notifyUser(user_id, ["devices", "onboarding"])
        return c.json({ device_id })
    })
    // The onboarding questions: those of the user's language survey, plus the ids already answered, or { skip: true } (recorded as skipped) when there are none.
    .get("/onboarding/questionnaire", async (c) => {
        const user_id = c.get("user_id")
        const lang = pickLang(getCookie(c, LANG_COOKIE), c.req.header("accept-language"))
        const survey = await onboardingSurvey(lang)
        if (survey && survey.open && survey.lang === lang) return c.json({ survey_id: survey.survey_id, questions: askedQuestions(survey.questions, c.req.query("computer") === "1"), answered: await answeredQuestions(user_id) })
        if (await recordStep(user_id, OnboardingStep.QuestionnaireSkipped)) reportOnboarding(c, { step: "questionnaire_skipped" })
        void notifyUser(user_id, "onboarding")
        return c.json({ skip: true as const })
    })
    // One answer, saved the moment it is given: { question, computer?, q_<id>, q_<id>_other }. `done` once every required question has one.
    .post("/onboarding/questionnaire/answer", async (c) => {
        const user_id = c.get("user_id")
        const lang = pickLang(getCookie(c, LANG_COOKIE), c.req.header("accept-language"))
        const survey = await onboardingSurvey(lang)
        if (!survey || !survey.open) return c.json(notFound, 404)
        const form = await c.req.json().catch(() => undefined)
        if (typeof form !== "object" || form === null || Array.isArray(form) || typeof (form as { question?: unknown }).question !== "string") return c.json({ error: "invalid" }, 400)
        const asked = askedQuestions(survey.questions, (form as { computer?: unknown }).computer === true)
        const saved = await saveAnswer(user_id, { ...survey, questions: asked }, (form as { question: string }).question, form as Record<string, unknown>)
        if (saved.result === "invalid") return c.json({ error: "invalid" }, 400)
        // The question and its chosen options (their ids), never what the user typed.
        if (saved.first) track(c, "onboarding_answer", { question: (form as { question: string }).question, answer: (saved.answer.options ?? []).join(","), lang })
        void notifyUser(user_id, "onboarding")
        if (!saved.complete) return c.json({ done: false as const })
        return c.json({ done: true as const, step: await stepAfter(c, user_id, "questionnaire", saved.newlyComplete) })
    })
    .post("/onboarding/questionnaire/skip", async (c) => {
        const user_id = c.get("user_id")
        const written = await recordStep(user_id, OnboardingStep.QuestionnaireSkipped)
        void notifyUser(user_id, "onboarding")
        return c.json({ step: await stepAfter(c, user_id, "questionnaire_skipped", written) })
    })
    // The pair step can be skipped once, and only without a paired device: the next step asks why, then pairing comes back (without Skip).
    .post("/onboarding/pair/skip", async (c) => {
        const user_id = c.get("user_id")
        if ((await currentStepDetail(user_id)).step !== "pair") return c.json({ error: "not_pairing" }, 409)
        // Once: asking again (the button is gone after the first time) changes nothing.
        if (!(await recordStep(user_id, OnboardingStep.PairSkipped))) return c.json({ error: "already_skipped" }, 409)
        void notifyUser(user_id, "onboarding")
        return c.json({ step: await stepAfter(c, user_id, "pair_skipped") })
    })
    // What happens on the pair step: { event, mode, error? }. PostHog hears each one, the steps keep who got how far.
    .post("/onboarding/pair/event", async (c) => {
        const user_id = c.get("user_id")
        const body = pairEvent.safeParse(await c.req.json().catch(() => null))
        if (!body.success) return c.json(invalid, 400)
        if ((await currentStepDetail(user_id)).step !== "pair") return c.json({ error: "not_pairing" }, 409)
        const { event, mode, error } = body.data
        await recordStep(user_id, PAIR_EVENTS[event])
        track(c, "onboarding_step", { step: `pair_${event}`, mode, ...(error ? { error } : {}), lang: pickLang(getCookie(c, LANG_COOKIE), c.req.header("accept-language")) })
        if (error) notifyDiscord("onboarding", `User #${user_id} pairing failed (${mode}): **${error}**`, `onboarding:${user_id}:pair:${error}`)
        return c.json({ ok: true as const })
    })
    // Why pairing was skipped: { reason, other? }, one of `PAIR_SKIP_REASONS`.
    .post("/onboarding/pair/reason", async (c) => {
        const user_id = c.get("user_id")
        if ((await currentStepDetail(user_id)).step !== "skipreason") return c.json({ error: "not_asked" }, 409)
        const body = (await c.req.json().catch(() => null)) as { reason?: unknown; other?: unknown } | null
        const saved = await savePairSkipReason(user_id, body?.reason, body?.other)
        if (!saved) return c.json({ error: "invalid" }, 400)
        void notifyUser(user_id, "onboarding")
        return c.json({ step: await stepAfter(c, user_id, "pair_skip_reason", saved.newly) })
    })
    // The greeting step (src/greetings.ts). Its writes are refused on any other step.
    .get("/onboarding/greeting", async (c) => c.json(await getGreeting(c.get("user_id"))))
    .use("/onboarding/greeting/*", async (c, next) => {
        if ((await currentStepDetail(c.get("user_id"))).step !== "greeting") return c.json({ error: "not_greeting" }, 409)
        await next()
    })
    // Out of the greeting step, to the dashboard.
    .post("/onboarding/greeting/skip", async (c) => {
        const user_id = c.get("user_id")
        const written = await recordStep(user_id, OnboardingStep.GreetingSkipped)
        void notifyUser(user_id, "onboarding")
        return c.json({ step: await stepAfter(c, user_id, "greeting_skipped", written) })
    })
    .post("/onboarding/greeting/occasion", async (c) => {
        const user_id = c.get("user_id")
        const body = (await c.req.json().catch(() => null)) as { occasion?: unknown } | null
        const occasion = await chooseOccasion(user_id, body?.occasion)
        if (!occasion) return c.json(invalid, 400)
        reportGreeting(c, "greeting_occasion", { occasion, suggested: await suggestedOccasion(user_id) })
        return c.json({ ok: true as const })
    })
    .post("/onboarding/greeting/design", async (c) => {
        const body = (await c.req.json().catch(() => null)) as { design?: unknown } | null
        const design = await chooseDesign(c.get("user_id"), body?.design)
        if (!design) return c.json(invalid, 400)
        reportGreeting(c, "greeting_template", { design })
        return c.json({ ok: true as const })
    })
    // The user leaves for the Google import: what is added from now on is what it brought.
    .post("/onboarding/greeting/google", async (c) => {
        await leaveForGoogle(c.get("user_id"))
        await recordStep(c.get("user_id"), OnboardingStep.GreetingGoogle)
        reportGreeting(c, "greeting_google")
        return c.json({ ok: true as const })
    })
    // Free here, unlike the Groups tab's. Only the groups the number may write to.
    .post("/onboarding/greeting/groups", async (c) => {
        const user_id = c.get("user_id")
        try {
            const { device_id } = await greetingDevice(user_id)
            const { groups } = await getGroups(user_id, { device_id }, { free: true })
            await recordStep(user_id, OnboardingStep.GreetingGroups)
            reportGreeting(c, "greeting_groups")
            return c.json({ groups: groups.flatMap((g) => (g.token ? [{ name: g.name, group_id: g.group_id, token: g.token }] : [])) })
        } catch (e) {
            if (e instanceof TooSoonError) return c.json({ error: "too_soon" }, 429)
            if (e instanceof WhatsAppUnavailableError || e instanceof DeviceNotPairedError) return c.json({ error: "whatsapp_unavailable" }, 502)
            throw e
        }
    })
    // Imports the picked groups: { tokens } of the fetch.
    .post("/onboarding/greeting/group", async (c) => {
        const user_id = c.get("user_id")
        const body = z.object({ tokens: z.array(z.string()).min(1).max(BATCH_MAX) }).safeParse(await c.req.json().catch(() => null))
        if (!body.success) return c.json(invalid, 400)
        try {
            const group_ids: number[] = []
            for (const token of body.data.tokens) group_ids.push((await addGroup(user_id, { token })).group_id)
            await recordStep(user_id, OnboardingStep.GreetingContact)
            reportGreeting(c, "greeting_contact", { method: "group" })
            return c.json({ group_ids })
        } catch (e) {
            if (e instanceof LimitError) return c.json({ error: "limit" }, 429)
            if (e instanceof ValidationError || e instanceof z.ZodError) return c.json(invalid, 400)
            if (e instanceof NotFoundError) return c.json(notFound, 404)
            throw e
        }
    })
    .post("/onboarding/greeting/contact", async (c) => {
        const user_id = c.get("user_id")
        try {
            const contact = await addContact(user_id, await c.req.json().catch(() => null))
            await recordStep(user_id, OnboardingStep.GreetingContact)
            reportGreeting(c, "greeting_contact", { method: "manual" })
            return c.json({ contact_id: contact.contact_id })
        } catch (e) {
            if (e instanceof DuplicatePhoneError) return c.json({ error: "duplicate" }, 409)
            if (e instanceof LimitError) return c.json({ error: "limit" }, 429)
            if (e instanceof z.ZodError) return c.json(invalid, 400)
            throw e
        }
    })
    .post("/onboarding/greeting/schedule", async (c) => {
        const user_id = c.get("user_id")
        const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null
        try {
            const r = await scheduleGreeting(user_id, body ?? {}, pickLang(getCookie(c, LANG_COOKIE), c.req.header("accept-language")))
            if (r.result === "invalid") return c.json(invalid, 400)
            if (r.result !== "scheduled") return c.json({ error: r.result }, 409)
            if (r.newRecipient) reportGreeting(c, "greeting_contact", { method: "existing" })
            reportGreeting(c, "greeting_scheduled", { occasion: r.occasion, design: r.design, recipient: r.recipient })
            void notifyUser(user_id, "onboarding")
            return c.json({ step: await stepAfter(c, user_id), dtstart: r.dtstart, count: r.count })
        } catch (e) {
            if (e instanceof NotFoundError) return c.json(notFound, 404)
            if (e instanceof LimitError) return c.json({ error: "limit" }, 429)
            if (e instanceof ValidationError) return c.json(invalid, 400)
            throw e
        }
    })
    .post("/onboarding/test", async (c) => {
        const user_id = c.get("user_id")
        const device = await db.selectFrom("devices").select("device_id").where("user_id", "=", user_id).where("paired", "=", true).orderBy("device_id").limit(1).executeTakeFirst()
        if (!device) return c.json({ error: "device_not_paired" }, 409)
        const failed = await sendDeviceTest(user_id, device.device_id, pickLang(getCookie(c, LANG_COOKIE), c.req.header("accept-language")))
        if (failed) {
            if (failed.error !== "too_soon") testFailures.set(user_id, Date.now())
            return c.json({ error: failed.error }, failed.status)
        }
        testFailures.delete(user_id)
        const written = await recordStep(user_id, OnboardingStep.TestSent)
        void notifyUser(user_id, "onboarding")
        return c.json({ step: await stepAfter(c, user_id, "test", written) })
    })
    .post("/onboarding/test/skip", async (c) => {
        const user_id = c.get("user_id")
        const at = testFailures.get(user_id)
        if (at === undefined || Date.now() - at > ONBOARDING_SKIP_AFTER_FAILURE_MS) return c.json({ error: "not_failed" }, 409)
        const written = await recordStep(user_id, OnboardingStep.TestSkipped)
        void notifyUser(user_id, "onboarding")
        return c.json({ step: await stepAfter(c, user_id, "test_skipped", written) })
    })
    // Web-only: starts pairing an unpaired device by link code (the worker keeps the attempt open); the phone is the one the code is typed on.
    .post("/devices/:id/pair-code", async (c) => {
        const id = parseId(c.req.param("id"))
        if (id === null) return c.json(notFound, 404)
        const body = z.object({ phone: phoneSchema }).safeParse(await c.req.json().catch(() => null))
        if (!body.success) return c.json(invalid, 400)
        try {
            const r = await pairDevice(c.get("user_id"), { device_id: id, method: "code", phone: body.data.phone }, origin(c))
            if (r.method !== "code") return c.json(invalid, 400)
            return c.json({ code: r.code, expires_in: r.expires_in })
        } catch (e) {
            const f = pairingFailure(e)
            return c.json({ error: f.error }, f.status)
        }
    })
    // Web-only: whether the device paired, and how its last link-code attempt went.
    .get("/devices/:id/pairing", async (c) => {
        const id = parseId(c.req.param("id"))
        if (id === null) return c.json(notFound, 404)
        try {
            const r = await getPairingStatus(c.get("user_id"), { device_id: id })
            return c.json(r.status === "failed" ? { status: "failed" as const, error: r.code } : { status: r.status })
        } catch (e) {
            const f = pairingFailure(e)
            return c.json({ error: f.error }, f.status)
        }
    })
    // Web-only: sends an informative test message from the device to its own number (through the worker, not the queue: no schedule, run or credit).
    .post("/devices/:id/test", async (c) => {
        const id = parseId(c.req.param("id"))
        if (id === null) return c.json(notFound, 404)
        const failed = await sendDeviceTest(c.get("user_id"), id, pickLang(getCookie(c, LANG_COOKIE), c.req.header("accept-language")))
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
