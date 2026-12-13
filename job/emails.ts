// The event emails (device logged out, out of credits), recorded where they happen as `notifications`
// rows with `data` and sent here: `bun job/emails.ts`, every 15 minutes (app.yml). A row is claimed before sending, so
// two runs send it once; the claim expires, so a run that was killed leaves nothing stuck.
import { sql } from "kysely"
import { db } from "../db"
import { reportError } from "../src/discord"
import { sendEmail, type EmailInput } from "../src/email"
import { deviceLoggedOutEmail, outOfCreditsEmail } from "../src/email-templates"
import { EmailKind, logEmail, tagEmail } from "../src/funnel"
import type { Lang } from "../src/i18n"
import { runJob } from "../src/job"
import { EMAIL_CLAIM_MS, EMAIL_PAUSE_MS, EMAIL_TRIES } from "../src/limits"
import { Notification, type NotificationData } from "../src/notifications"

const PENDING_TYPES = [Notification.DeviceLoggedOut, Notification.OutOfCredits]

/** The email of one row, or null when it no longer applies. */
async function compose(row: { user_id: number; type: number; data: NotificationData }, lang: Lang) {
    if (row.type === Notification.DeviceLoggedOut) {
        const { device_id, name } = row.data as { device_id: number; name: string }
        const device = await db.selectFrom("devices").select("paired").where("user_id", "=", row.user_id).where("device_id", "=", device_id).executeTakeFirst()
        // Paired again, or deleted: there is nothing left to ask for.
        return device && !device.paired ? deviceLoggedOutEmail(lang, name) : null
    }
    return outOfCreditsEmail(lang)
}

type Options = { send?: (e: EmailInput) => Promise<unknown>; pauseMs?: number }

export async function sendPendingEmails(now = new Date(), opts: Options = {}): Promise<{ sent: number; failed: number; dropped: number }> {
    // Tests inject `send`; otherwise nothing is claimed or sent under `bun test`.
    const send = opts.send ?? (process.env.NODE_ENV === "test" ? null : sendEmail)
    const result = { sent: 0, failed: 0, dropped: 0 }
    if (!send) return result
    const expired = new Date(now.getTime() - EMAIL_CLAIM_MS)
    const pending = await db
        .selectFrom("notifications")
        .select("notification_id")
        .where("type", "in", PENDING_TYPES)
        .where("data", "is not", null)
        .where("sent_at", "is", null)
        .where("tries", "<", EMAIL_TRIES)
        .orderBy("notification_id")
        .execute()
    for (const { notification_id } of pending) {
        const row = await db
            .updateTable("notifications")
            .set({ claimed_at: now, tries: sql<number>`tries + 1` })
            .where("notification_id", "=", notification_id)
            .where("sent_at", "is", null)
            .where("tries", "<", EMAIL_TRIES)
            .where((eb) => eb.or([eb("claimed_at", "is", null), eb("claimed_at", "<=", expired)]))
            .returning(["user_id", "type", "data", "tries"])
            .executeTakeFirst()
        if (!row) continue
        try {
            const user = await db.selectFrom("users").select(["email", "lang"]).where("user_id", "=", row.user_id).executeTakeFirst()
            const email = user && (await compose({ ...row, data: row.data! }, user.lang))
            if (!user || !email) {
                await db.deleteFrom("notifications").where("notification_id", "=", notification_id).execute()
                result.dropped++
                continue
            }
            if (result.sent + result.failed > 0) await Bun.sleep(opts.pauseMs ?? EMAIL_PAUSE_MS)
            const tagged = tagEmail({ to: user.email, ...email })
            await send(tagged.email)
            await logEmail(row.user_id, row.type === Notification.DeviceLoggedOut ? EmailKind.LoggedOut : EmailKind.OutOfCredits, tagged.token, now)
            await db.updateTable("notifications").set({ sent_at: now }).where("notification_id", "=", notification_id).execute()
            result.sent++
        } catch (e) {
            console.error(`emails: notification #${notification_id} to user #${row.user_id} failed:`, e instanceof Error ? e.message : e)
            reportError(row.tries >= EMAIL_TRIES ? "an event email was given up" : "event email", e)
            result.failed++
        }
    }
    return result
}

if (import.meta.main) await runJob("emails", () => sendPendingEmails())
