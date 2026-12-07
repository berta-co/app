// Giving credits (gifts) and what follows. No email is sent from here: the pairing worker rewards referrals through it
// (src/referrals.ts), and it may not reach an email sender (worker/imports.test.ts). The low-credit email is in src/credits.ts.
import type { Transaction } from "kysely"
import { CreditSource, type Database } from "../db"
import { RUNWAY_ALERT_DAYS } from "./limits"
import { Notification, clearNotifications, type NotificationType } from "./notifications"
import { notifyUser } from "./push"
import { getRunway } from "./runway"

/** Records a gift inside the caller's transaction (`source` is `gift` unless it says what the credits are for); the caller runs `afterGift` once it committed. */
export const recordGift = (trx: Transaction<Database>, userId: number, credits: number, note?: string, source: CreditSource = CreditSource.gift) =>
    trx.insertInto("credit_packs").values({ user_id: userId, credits, source, note: note ?? null }).execute()

/** What follows a committed gift: credit emails may be sent again, and open dashboards learn the new balance. */
export async function afterGift(userId: number): Promise<void> {
    await rearmCreditEmails(userId)
    void notifyUser(userId, ["credits", "credit_packs"])
}

export const RUNWAY_TYPES: Record<(typeof RUNWAY_ALERT_DAYS)[number], NotificationType> = { 30: Notification.RunwayDays30, 7: Notification.RunwayDays7, 2: Notification.RunwayDays2 }

/**
 * After credits are added: allow the emails that no longer apply to be sent again (the out-of-credits one, and runway alerts
 * for thresholds the new balance clears). Schedules paused for lack of credits stay paused: resuming them is up to the user.
 */
export async function rearmCreditEmails(userId: number): Promise<void> {
    const { balance, days_left } = await getRunway(userId)
    if (balance > 0) await clearNotifications(userId, [Notification.OutOfCredits])
    const cleared = RUNWAY_ALERT_DAYS.filter((d) => days_left === null || days_left > d).map((d) => RUNWAY_TYPES[d])
    if (cleared.length) await clearNotifications(userId, cleared)
}
