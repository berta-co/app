// Email notification log: one `notifications` row per email to a user. Used as history, to rate-limit, and (rows with
// `data`) as the queue of event emails that job/emails.ts sends.
import { sql, type Transaction } from "kysely"
import { db, type Database } from "../db"

/** App-level enum stored in `notifications.type` (smallint). Never renumber; only append. */
export const Notification = {
    LowCredits: 1,
    MessageSkipped: 2,
    DeviceLoggedOut: 3,
    /** Runway alerts: credits are expected to run out within 30 / 7 / 2 days (src/credits.ts). LowCredits and MessageSkipped are no longer sent. */
    RunwayDays30: 4,
    RunwayDays7: 5,
    RunwayDays2: 6,
    OutOfCredits: 7,
    /** No longer sent: a failed send does not pause a schedule. */
    SchedulePaused: 8,
    /** Taken off the waitlist; no longer sent (users activate themselves from an invitation). */
    Activated: 9,
    /** Signed up (src/welcome.ts). */
    Welcome: 10,
} as const
export type NotificationType = (typeof Notification)[keyof typeof Notification]

/** What job/emails.ts needs to write the email: a row with data is waiting to be sent until `sent_at` is set. */
export type NotificationData = Record<string, string | number>

/**
 * Records a notification unless the user already has one of `blockedBy` (default: the same type), optionally only
 * counting those newer than `within` (a Postgres interval like '1 day'). Returns whether it was recorded, i.e. whether
 * the caller should send the email (with `data`, job/emails.ts does). Atomic per user (advisory lock), so concurrent
 * callers email once. `trx` records it with the change it tells about.
 */
export async function claimNotification(userId: number, type: NotificationType, opts: { blockedBy?: NotificationType[]; within?: string; data?: NotificationData; trx?: Transaction<Database> } = {}): Promise<boolean> {
    const blockedBy = opts.blockedBy ?? [type]
    const claim = async (trx: Transaction<Database>) => {
        await sql`select pg_advisory_xact_lock(2, ${userId})`.execute(trx)
        let q = trx.selectFrom("notifications").select("notification_id").where("user_id", "=", userId).where("type", "in", blockedBy)
        if (opts.within) q = q.where("created_at", ">", sql<Date>`now() - ${opts.within}::interval`)
        if (await q.executeTakeFirst()) return false
        await trx.insertInto("notifications").values({ user_id: userId, type, data: opts.data ?? null }).execute()
        return true
    }
    return opts.trx ? claim(opts.trx) : db.transaction().execute(claim)
}

/** Forgets a user's notifications of these types (credits were added: the next low-credit email may be sent again). */
export const clearNotifications = (userId: number, types: NotificationType[]) =>
    db.deleteFrom("notifications").where("user_id", "=", userId).where("type", "in", types).execute()
