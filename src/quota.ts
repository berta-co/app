// Enforces the per-user limits of src/limits.ts against the database. Contacts / templates / schedules / devices are capped by BASE plus the
// user's one-time add-on purchases (limit_purchases) and the admin panel's changes (limit_adjustments); sending is paid with credits (src/credits.ts). Every API function that adds
// a contact, template, schedule or device (or reactivates a completed schedule) must do it inside withRoom (or lockLimits + assertCanAdd),
// and every send path must call assertCanSend before inserting (src/api.ts), so the web UI and MCP share them.
import { sql, type Kysely, type RawBuilder, type Transaction } from "kysely"
import { db, type Database } from "../db"
import { BASE, DAILY_WINDOW_MS, FEEDBACK_PER_USER, LOW_CREDITS } from "./limits"
import { notifyUser } from "./push"

export type Resource = "contacts" | "groups" | "templates" | "schedules" | "devices" | "daily_messages"
export type Limited = Resource | "credits" | "feedback"
export type Usage = Record<Resource, { used: number; limit: number; purchased: number }> & { credits: { balance: number; low: boolean; granted: number; sent: number } }

type Executor = Kysely<Database> | Transaction<Database>

export class LimitError extends Error {
    constructor(
        readonly resource: Limited,
        readonly limit: number,
        /** For batch adds: how many more of the resource still fit. */
        readonly remaining?: number,
    ) {
        super(resource === "credits" ? "out of credits" : resource === "feedback" ? `limit reached: feedback (${limit})` : `limit reached: ${LABELS[resource]} (${limit})${remaining === undefined ? "" : `; only ${remaining} more fit`}`)
    }
}

export const LABELS: Record<Resource, string> = {
    contacts: "contacts",
    groups: "groups",
    templates: "templates",
    schedules: "schedules",
    devices: "devices",
    daily_messages: "messages per 24 hours",
}

/**
 * SQL: the messages sent to date, or after `since`, by `userId` (a value, or a column of the enclosing query): one credit
 * each. Counted from `sent` rows, which deleting a schedule, contact or device keeps, so that never lowers it.
 */
export const spentSql = (userId: number | RawBuilder<unknown>, since?: Date) =>
    sql<string>`(select count(*) from sent where sent.user_id = ${userId} and sent.status = 'sent'${since ? sql` and sent.created_at > ${since}` : sql``})`

/** SQL: the credits granted to date (net of refunds) to `userId`, as for `spentSql`. */
export const grantedSql = (userId: number | RawBuilder<unknown>) => sql<string>`(select coalesce(sum(credits), 0) from credit_packs where credit_packs.user_id = ${userId})`

/** Messages the user has sent, or sent after `since`. */
export async function spentCount(userId: number, executor: Executor = db, since?: Date): Promise<number> {
    const row = await executor.selectNoFrom(spentSql(userId, since).as("n")).executeTakeFirstOrThrow()
    return Number(row.n)
}

/** Credits granted minus messages sent. May be negative: a small overdraft is accepted. */
export async function getBalance(userId: number, executor: Executor = db): Promise<number> {
    const row = await executor.selectNoFrom(sql<string>`${grantedSql(userId)} - ${spentSql(userId)}`.as("n")).executeTakeFirstOrThrow()
    return Number(row.n)
}

/** Current usage against BASE + purchased add-ons + admin adjustments, plus the credit balance. Schedules count active (not completed) ones, daily_messages the sends of the last 24 hours. */
export async function getUsage(userId: number, executor: Executor = db): Promise<Usage> {
    const user = await executor.selectFrom("users").select("user_id").where("user_id", "=", userId).executeTakeFirst()
    if (!user) throw new Error("user not found")

    const row = await executor
        .selectNoFrom((eb) => [
            eb.selectFrom("contacts").select(eb.fn.countAll<string>().as("n")).where("user_id", "=", userId).as("contacts"),
            eb.selectFrom("groups").select(eb.fn.countAll<string>().as("n")).where("user_id", "=", userId).as("groups"),
            eb.selectFrom("templates").select(eb.fn.countAll<string>().as("n")).where("user_id", "=", userId).as("templates"),
            // Contacts' and groups' schedules share one limit.
            sql<string>`(select count(*) from schedules where user_id = ${userId} and not completed) + (select count(*) from group_schedules where user_id = ${userId} and not completed)`.as("schedules"),
            eb.selectFrom("devices").select(eb.fn.countAll<string>().as("n")).where("user_id", "=", userId).as("devices"),
            spentSql(userId, new Date(Date.now() - DAILY_WINDOW_MS)).as("daily_messages"),
            spentSql(userId).as("sent"),
            grantedSql(userId).as("granted"),
        ])
        .executeTakeFirstOrThrow()
    const used: Record<Resource, string | number | bigint | null> = row
    const bought = await executor.selectFrom("limit_purchases").select(["resource", sql<string>`sum(amount)`.as("n")]).where("user_id", "=", userId).groupBy("resource").execute()
    const purchased = (r: Resource) => Number(bought.find((b) => b.resource === r)?.n ?? 0)
    const adjusted = await executor.selectFrom("limit_adjustments").select(["resource", "amount"]).where("user_id", "=", userId).execute()
    const adjustment = (r: Resource) => adjusted.find((a) => a.resource === r)?.amount ?? 0
    const granted = Number(row.granted)
    const sent = Number(row.sent)
    const balance = granted - sent

    // Never below zero: a refund can take away a purchase that a lowered limit had counted on.
    const entry = (r: Resource) => ({ used: Number(used[r]), limit: Math.max(0, BASE[r] + purchased(r) + adjustment(r)), purchased: purchased(r) })
    return { contacts: entry("contacts"), groups: entry("groups"), templates: entry("templates"), schedules: entry("schedules"), devices: entry("devices"), daily_messages: entry("daily_messages"), credits: { balance, low: balance <= LOW_CREDITS, granted, sent } }
}

/**
 * Sets limits to these values (the admin panel): stored as the difference from BASE + purchases, so later purchases still add
 * to them. Lowering a limit below what is used removes nothing.
 */
export async function setLimits(userId: number, limits: Partial<Record<Resource, number>>): Promise<void> {
    await db.transaction().execute(async (trx) => {
        await lockLimits(userId, trx)
        const usage = await getUsage(userId, trx)
        for (const [resource, limit] of Object.entries(limits) as [Resource, number][]) {
            const amount = limit - BASE[resource] - usage[resource].purchased
            if (amount === 0) await trx.deleteFrom("limit_adjustments").where("user_id", "=", userId).where("resource", "=", resource).execute()
            else
                await trx
                    .insertInto("limit_adjustments")
                    .values({ user_id: userId, resource, amount })
                    .onConflict((oc) => oc.columns(["user_id", "resource"]).doUpdateSet({ amount, updated_at: new Date() }))
                    .execute()
        }
    })
    void notifyUser(userId, "limits")
}

/** Throws LimitError if adding `count` more of `resource` would exceed the user's limit. */
export async function assertCanAdd(userId: number, resource: Resource, count = 1, executor: Executor = db) {
    const usage = await getUsage(userId, executor)
    if (usage[resource].used + count > usage[resource].limit) throw new LimitError(resource, usage[resource].limit, count > 1 ? Math.max(0, usage[resource].limit - usage[resource].used) : undefined)
}

/**
 * Runs `add` only if `count` more of `resource` fit, in one transaction that holds a per-user lock until commit, so parallel
 * requests cannot all pass the check. Everything inside `add` must use `trx` (another connection could exhaust the pool).
 */
export const withRoom = <T>(userId: number, resource: Resource, count: number, add: (trx: Transaction<Database>) => Promise<T>): Promise<T> =>
    db.transaction().execute(async (trx) => {
        await lockLimits(userId, trx)
        await assertCanAdd(userId, resource, count, trx)
        return add(trx)
    })

/** The lock of `withRoom`, for a transaction that only sometimes adds something. */
export const lockLimits = (userId: number, trx: Transaction<Database>) => sql`select pg_advisory_xact_lock(4, ${userId})`.execute(trx)

/**
 * Throws LimitError("credits") when the balance can't cover `count` messages, else LimitError("daily_messages") when they
 * would pass the 24 hour limit. Concurrent sends may overdraw, or pass the limit, slightly.
 */
export async function assertCanSend(userId: number, count = 1, executor: Executor = db) {
    if ((await getBalance(userId, executor)) < count) throw new LimitError("credits", 0)
    await assertCanAdd(userId, "daily_messages", count, executor)
}

/** Feedback slots left: FEEDBACK_PER_USER minus the user's current feedback (deleting one frees a slot). */
export async function getFeedbackRemaining(userId: number, executor: Executor = db): Promise<number> {
    const row = await executor.selectFrom("feedback").select(sql<string>`count(*)`.as("n")).where("user_id", "=", userId).executeTakeFirstOrThrow()
    return Math.max(0, FEEDBACK_PER_USER - Number(row.n))
}

/** Throws LimitError("feedback") when the user already has FEEDBACK_PER_USER feedbacks. */
export async function assertCanAddFeedback(userId: number, executor: Executor = db) {
    if ((await getFeedbackRemaining(userId, executor)) < 1) throw new LimitError("feedback", FEEDBACK_PER_USER)
}
