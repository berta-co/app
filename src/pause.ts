// Pausing a user who ran out of credits. Apart from src/credits.ts because the worker does this and sends no email: the
// email is recorded here and sent by job/emails.ts.
import { db } from "../db"
import { Notification, claimNotification } from "./notifications"
import { notifyUser } from "./push"
import { dropPending } from "./runs"

/**
 * Out of credits (docs/scheduling.md): pauses all the user's schedules as the user would, dropping their pending runs, and
 * records the email, once (until credits are added). Resuming is up to the user. One-time messages stay.
 */
export async function pauseAll(userId: number): Promise<void> {
    await db.transaction().execute(async (trx) => {
        // The schedule rows first, then their runs, as planning and the user's actions lock them. All of them, so that one
        // being resumed right now is waited for; in a fixed order, so that two calls cannot deadlock.
        const schedules = await trx.selectFrom("schedules").select("schedule_id").where("user_id", "=", userId).orderBy("schedule_id").forUpdate().execute()
        // The update can also find a schedule committed after the select began, which it then locks too: drop its run as well.
        const updated = await trx.updateTable("schedules").set({ active: false }).where("user_id", "=", userId).where("active", "=", true).returning("schedule_id").execute()
        const ids = new Set([...schedules, ...updated].map((s) => s.schedule_id))
        await dropPending(trx, userId, [...ids])
        // The groups' schedules, in the same way and always second.
        const groups = await trx.selectFrom("group_schedules").select("group_schedule_id").where("user_id", "=", userId).orderBy("group_schedule_id").forUpdate().execute()
        const paused = await trx.updateTable("group_schedules").set({ active: false }).where("user_id", "=", userId).where("active", "=", true).returning("group_schedule_id").execute()
        await dropPending(trx, userId, [...new Set([...groups, ...paused].map((s) => s.group_schedule_id))], "group_schedule_id")
        await claimNotification(userId, Notification.OutOfCredits, { data: {}, trx })
    })
    void notifyUser(userId, "schedules")
}
