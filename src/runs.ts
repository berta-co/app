// Runs: the rows of run_at, one per message to send (docs/scheduling.md). A run is pending while it has no `sent` row.
import { sql, type Transaction } from "kysely"
import { db, type Database } from "../db"
import { LOOKAHEAD_MS, MISSED_LOOKBACK_MS, RUN_LATE_MS } from "./limits"
import { notifyUser } from "./push"

/** A run as the worker queues it. */
export type QueuedRun = { run_id: number; device_id: number; at: Date }

/** The result of a send. A failure names what is known of the message; the rest of the run stays as it is. */
export type Outcome =
    | { status: "sent"; recipient_name: string; recipient_phone: string; body: string }
    | { status: "failed"; error: string; recipient_name?: string; recipient_phone?: string; body?: string }

/**
 * SQL: the device of a row of `run_at` left joined to its schedule, or to its group schedule and that one's group: a
 * one-time run has its own, any other its schedule's or its group's.
 */
export const runDeviceId = sql<number>`coalesce(schedules.device_id, groups.device_id, run_at.device_id)`

/** `run_at` left joined to what a run may belong to: `schedules`, or `group_schedules` and `groups`. */
export const runsWithSource = () =>
    db
        .selectFrom("run_at")
        .leftJoin("schedules", (join) => join.onRef("schedules.user_id", "=", "run_at.user_id").onRef("schedules.schedule_id", "=", "run_at.schedule_id"))
        .leftJoin("group_schedules", (join) => join.onRef("group_schedules.user_id", "=", "run_at.user_id").onRef("group_schedules.group_schedule_id", "=", "run_at.group_schedule_id"))
        .leftJoin("groups", (join) => join.onRef("groups.user_id", "=", "group_schedules.user_id").onRef("groups.group_id", "=", "group_schedules.group_id"))

/** SQL: whether a row of `run_at` in the enclosing query has a result. */
export const hasResult = sql<boolean>`exists (select 1 from sent where sent.run_at_id = run_at.run_at_id)`

/** The pending runs to queue now: those due from RUN_LATE_MS ago to LOOKAHEAD_MS ahead, oldest first. */
export async function pendingRuns(now: Date, only: { userId?: number; deviceId?: number; runId?: number } = {}): Promise<QueuedRun[]> {
    let query = runsWithSource()
        .select(["run_at.run_at_id as run_id", runDeviceId.as("device_id"), "run_at.at"])
        .where("run_at.at", ">=", new Date(now.getTime() - RUN_LATE_MS))
        .where("run_at.at", "<=", new Date(now.getTime() + LOOKAHEAD_MS))
        .where(({ not }) => not(hasResult))
        .orderBy("run_at.at")
        .orderBy("run_at.run_at_id")
    if (only.userId !== undefined) query = query.where("run_at.user_id", "=", only.userId)
    if (only.deviceId !== undefined) query = query.where(runDeviceId, "=", only.deviceId)
    if (only.runId !== undefined) query = query.where("run_at.run_at_id", "=", only.runId)
    return query.execute()
}

/**
 * Records as missed the pending runs that are too late to be sent, as far back as MISSED_LOOKBACK_MS, and pings their
 * users' dashboards. Returns how many. A locked run (its result is being recorded, or it is being deleted) is left for the
 * next call.
 */
export async function markMissed(now: Date): Promise<number> {
    const rows = await db
        .insertInto("sent")
        .columns(["run_at_id", "user_id", "status"])
        .expression((eb) =>
            eb
                .selectFrom("run_at")
                .select(["run_at_id", "user_id", sql<"missed">`'missed'`.as("status")])
                .where("at", ">=", new Date(now.getTime() - MISSED_LOOKBACK_MS))
                .where("at", "<", new Date(now.getTime() - RUN_LATE_MS))
                .where(({ not }) => not(hasResult))
                .forUpdate()
                .skipLocked(),
        )
        // A result committed since the statement began wins.
        .onConflict((conflict) => conflict.column("run_at_id").doNothing())
        .returning("user_id")
        .execute()
    for (const userId of new Set(rows.map((row) => row.user_id))) void notifyUser(userId, ["schedules"])
    return rows.length
}

/**
 * Records the result of a run, once: it replaces "missed", and any other result stays. A run deleted during the send
 * still gets its result (a sent message is always charged); a user deleted meanwhile has nothing left to record. Throws
 * only when nothing is known to be written: call it again until it does not.
 */
export async function recordResult(run: { run_id: number; user_id: number }, outcome: Outcome): Promise<void> {
    const { run_id, user_id } = run
    const result = { status: outcome.status, error: outcome.status === "failed" ? outcome.error : null }
    // Only what the outcome names (an undefined column is left alone): a one-time run keeps the body it was created with.
    const { recipient_name, recipient_phone, body } = outcome
    const message = { recipient_name, recipient_phone, body }
    try {
        await db.transaction().execute(async (trx) => {
            // First, also with nothing to write to it: dropPending relies on this lock to keep a run that is getting its result.
            await trx.selectFrom("run_at").select("run_at_id").where("user_id", "=", user_id).where("run_at_id", "=", run_id).forUpdate().execute()
            const written = await trx
                .insertInto("sent")
                .values({ run_at_id: run_id, user_id, ...result })
                .onConflict((conflict) =>
                    conflict
                        .column("run_at_id")
                        // created_at too: the daily limit counts from when the message was sent.
                        .doUpdateSet({ ...result, created_at: sql<Date>`now()` })
                        .where("sent.user_id", "=", user_id)
                        .where("sent.status", "=", "missed"),
                )
                .returning("run_at_id")
                .executeTakeFirst()
            if (written && Object.values(message).some((value) => value !== undefined))
                await trx.updateTable("run_at").set(message).where("user_id", "=", user_id).where("run_at_id", "=", run_id).execute()
        })
    } catch (e) {
        // sent has one foreign key, to the user.
        if ((e as { errno?: string }).errno === "23503" || (e as { code?: string }).code === "23503") return
        throw e
    }
    void notifyUser(user_id, ["schedules", "credits", "limits"])
}

/**
 * Deletes these schedules' pending runs (of group schedules with `column` "group_schedule_id"); runs with a result stay.
 * The caller has locked the schedule rows.
 */
export async function dropPending(trx: Transaction<Database>, userId: number, scheduleIds: number[], column: "schedule_id" | "group_schedule_id" = "schedule_id"): Promise<void> {
    if (!scheduleIds.length) return
    // Locked first: a result being written holds its run's row, and only a statement started after that commit sees it.
    await trx.selectFrom("run_at").select("run_at_id").where("user_id", "=", userId).where(column, "in", scheduleIds).forUpdate().execute()
    await trx
        .deleteFrom("run_at")
        .where("user_id", "=", userId)
        .where(column, "in", scheduleIds)
        .where(({ not }) => not(hasResult))
        .execute()
}
