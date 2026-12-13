// Credits: the free grant, admin gifts and the low-credit email (gifts: src/credit-grants.ts). The balance itself is in src/quota.ts.
import { sql } from "kysely"
import { CreditSource, db } from "../db"
import { sendEmail } from "./email"
import { runwayEmail } from "./email-templates"
import { EmailKind, logEmail, tagEmail } from "./funnel"
import { notifyUser } from "./push"
import { claimNotification } from "./notifications"
import { afterGift, recordGift, rearmCreditEmails, RUNWAY_TYPES } from "./credit-grants"
import { getRunway } from "./runway"
import { FREE_CREDITS, RUNWAY_ALERT_DAYS } from "./limits"

/** Gives a new account its free credits once (the partial unique index makes it idempotent). True only when it granted them now, i.e. a new signup. */
export async function grantFreeCredits(userId: number): Promise<boolean> {
    const res = await db
        .insertInto("credit_packs")
        .values({ user_id: userId, credits: FREE_CREDITS, source: CreditSource.free })
        // The predicate must be a literal (not a bind parameter) to match the partial index: 0 = CreditSource.free.
        .onConflict((oc) => oc.column("user_id").where(sql<boolean>`source = 0`).doNothing())
        .executeTakeFirst()
    const granted = Number(res.numInsertedOrUpdatedRows ?? 0) > 0
    if (granted) void notifyUser(userId, ["credits", "credit_packs"])
    return granted
}

/** Admin / promo grant (scripts/grant.ts). */
export async function grantCredits(userId: number, credits: number, note?: string): Promise<void> {
    await db.transaction().execute((trx) => recordGift(trx, userId, credits, note))
    await afterGift(userId)
}

const recipientOf = (userId: number) => db.selectFrom("users").select(["email", "lang"]).where("user_id", "=", userId).executeTakeFirst()

/**
 * Emails the user when their credits are expected to run out within 30, 7 or 2 days (at the pace of the last 30 days), once per
 * threshold until credits are added. Crossing a smaller threshold also marks the larger ones, so only the tightest one is sent.
 * Best effort: a mail failure is logged, never thrown.
 */
export async function notifyRunway(userId: number): Promise<void> {
    try {
        const { balance, days_left } = await getRunway(userId)
        if (balance <= 0 || days_left === null) return
        const crossed = RUNWAY_ALERT_DAYS.filter((d) => days_left <= d)
        if (crossed.length === 0) return
        const tightest = Math.min(...crossed) as (typeof RUNWAY_ALERT_DAYS)[number]
        const claimed = await claimNotification(userId, RUNWAY_TYPES[tightest])
        for (const d of crossed) if (d !== tightest) await claimNotification(userId, RUNWAY_TYPES[d]) // already past those: never send them later
        if (!claimed) return
        const user = await recipientOf(userId)
        if (!user || process.env.NODE_ENV === "test") return
        const tagged = tagEmail({ to: user.email, ...runwayEmail(user.lang, days_left, balance) })
        await sendEmail(tagged.email)
        await logEmail(userId, EmailKind.Runway, tagged.token)
    } catch (e) {
        console.error("credits: runway notification failed:", e instanceof Error ? e.message : e)
    }
}

export { afterGift, recordGift, rearmCreditEmails }
