// Credit emails for users with active schedules: the runway alerts (credits expected to run out in 30 / 7 / 2 days at the pace of the
// last 30 days) and, for anyone who is out, pausing their schedules and the out-of-credits email. The send path already pauses
// right after the send that empties a balance (worker/process-run.ts); this catches the rest (a refund, an admin adjustment).
// The claims in `notifyRunway` / `pauseAll` make every email once per spell, so running this often is harmless.
// Runway emails are sent from here only; the out-of-credits one is recorded here and sent by job/emails.ts.
import { sql } from "kysely"
import { db } from "../db"
import { notifyRunway } from "../src/credits"
import { RUNWAY_ALERT_DAYS, RUNWAY_WINDOW_DAYS } from "../src/limits"
import { pauseAll } from "../src/pause"
import { grantedSql, spentSql } from "../src/quota"
import { daysLeft } from "../src/runway"
import { runJob } from "../src/job"

export async function alertCredits(now = new Date()): Promise<{ checked: number }> {
    const since = new Date(now.getTime() - RUNWAY_WINDOW_DAYS * 86_400_000)
    const users = await db
        .selectFrom("users as u")
        .select("u.user_id")
        .select(sql<string>`${grantedSql(sql.ref("u.user_id"))} - ${spentSql(sql.ref("u.user_id"))}`.as("balance"))
        .select(spentSql(sql.ref("u.user_id"), since).as("sent"))
        .where((eb) =>
            eb.or([
                eb.exists(eb.selectFrom("schedules as s").select(sql.lit(1).as("one")).whereRef("s.user_id", "=", "u.user_id").where("s.completed", "=", false).where("s.active", "=", true)),
                eb.exists(eb.selectFrom("group_schedules as g").select(sql.lit(1).as("one")).whereRef("g.user_id", "=", "u.user_id").where("g.completed", "=", false).where("g.active", "=", true)),
            ]),
        )
        .execute()
    const widest = Math.max(...RUNWAY_ALERT_DAYS)
    let checked = 0
    for (const u of users) {
        const balance = Number(u.balance)
        const left = daysLeft(balance, Number(u.sent))
        if (balance <= 0) (checked++, await pauseAll(u.user_id))
        else if (left !== null && left <= widest) (checked++, await notifyRunway(u.user_id))
    }
    return { checked }
}

if (import.meta.main) await runJob("credit-alerts", () => alertCredits())
