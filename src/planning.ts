// Planning (docs/scheduling.md): gives a live schedule without a future run its next one, in run_at.
import { sql, type Kysely, type Transaction } from "kysely"
import { db, type Database } from "../db"
import { notifyDiscord, reportError } from "./discord"
import { notifyUser } from "./push"
import { scheduleOptedOut } from "./removals"
import { nextOccurrence } from "./rrule"
import type { QueuedRun } from "./runs"

type Planned = { run: QueuedRun | null; changed: boolean }
const NOTHING: Planned = { run: null, changed: false }

/** A schedule is a contact's (`schedules`) or a group's (`group_schedules`); both are planned alike. */
export type ScheduleKind = "contact" | "group"

/** SQL: whether the schedule of the enclosing query has a run after `now`. */
const hasRunAfter = (kind: ScheduleKind, now: Date) =>
    kind === "contact"
        ? sql<boolean>`exists (select 1 from run_at r where r.user_id = schedules.user_id and r.schedule_id = schedules.schedule_id and r.at > ${now})`
        : sql<boolean>`exists (select 1 from run_at r where r.user_id = group_schedules.user_id and r.group_schedule_id = group_schedules.group_schedule_id and r.at > ${now})`

/**
 * The schedules of each kind that need a run: neither completed nor paused, on a paired device, none after `now` (and, for a
 * contact, who has not asked to stop).
 */
const due = (executor: Kysely<Database>, now: Date) => ({
    contact: () =>
        executor
            .selectFrom("schedules")
            .innerJoin("devices", (join) => join.onRef("devices.user_id", "=", "schedules.user_id").onRef("devices.device_id", "=", "schedules.device_id"))
            .innerJoin("users", "users.user_id", "schedules.user_id")
            .select(["schedules.user_id", "schedules.schedule_id as id", "devices.device_id", "users.timezone"])
            .where("schedules.completed", "=", false)
            .where("schedules.active", "=", true)
            .where("devices.paired", "=", true)
            .where(({ not }) => not(scheduleOptedOut))
            .where(({ not }) => not(hasRunAfter("contact", now))),
    group: () =>
        executor
            .selectFrom("group_schedules")
            .innerJoin("groups", (join) => join.onRef("groups.user_id", "=", "group_schedules.user_id").onRef("groups.group_id", "=", "group_schedules.group_id"))
            .innerJoin("devices", (join) => join.onRef("devices.user_id", "=", "groups.user_id").onRef("devices.device_id", "=", "groups.device_id"))
            .innerJoin("users", "users.user_id", "group_schedules.user_id")
            .select(["group_schedules.user_id", "group_schedules.group_schedule_id as id", "devices.device_id", "users.timezone"])
            .where("group_schedules.completed", "=", false)
            .where("group_schedules.active", "=", true)
            .where("devices.paired", "=", true)
            .where(({ not }) => not(hasRunAfter("group", now))),
})

/** Locks the schedule's row for the rest of the transaction. */
const lock = (trx: Transaction<Database>, kind: ScheduleKind, userId: number, id: number) =>
    kind === "contact"
        ? trx.selectFrom("schedules").select(["dtstart", "rrule", "active", "completed"]).where("user_id", "=", userId).where("schedule_id", "=", id).forUpdate().executeTakeFirst()
        : trx.selectFrom("group_schedules").select(["dtstart", "rrule", "active", "completed"]).where("user_id", "=", userId).where("group_schedule_id", "=", id).forUpdate().executeTakeFirst()

const complete = (trx: Transaction<Database>, kind: ScheduleKind, userId: number, id: number) =>
    kind === "contact"
        ? trx.updateTable("schedules").set({ completed: true }).where("user_id", "=", userId).where("schedule_id", "=", id).execute()
        : trx.updateTable("group_schedules").set({ completed: true }).where("user_id", "=", userId).where("group_schedule_id", "=", id).execute()

async function plan(trx: Transaction<Database>, kind: ScheduleKind, userId: number, id: number, now: Date): Promise<Planned> {
    const schedule = await lock(trx, kind, userId, id)
    if (!schedule || schedule.completed || !schedule.active) return NOTHING

    // A statement of its own: one that waited for the lock would still see the other tables as they were before the wait.
    const ready =
        kind === "contact"
            ? await due(trx, now).contact().where("schedules.user_id", "=", userId).where("schedules.schedule_id", "=", id).executeTakeFirst()
            : await due(trx, now).group().where("group_schedules.user_id", "=", userId).where("group_schedules.group_schedule_id", "=", id).executeTakeFirst()
    if (!ready) return NOTHING

    const next = nextOccurrence(schedule.dtstart, schedule.rrule, ready.timezone, now, true)
    if (next.status !== "found") {
        await complete(trx, kind, userId, id)
        // `ended` is the normal end of a rule. Anything else is a rule that can never work: tell the owner of the app.
        if (next.status !== "ended") {
            const reason = next.status === "invalid" ? next.error : "no date found"
            const what = kind === "contact" ? "schedule" : "group schedule"
            notifyDiscord("error", `stopped ${what} #${id} (user #${userId}), bad rule ${schedule.rrule}: ${reason}`, `rrule:${kind}:${id}`)
        }
        return { run: null, changed: true }
    }

    const column = kind === "contact" ? "schedule_id" : "group_schedule_id"
    const row = await trx
        .insertInto("run_at")
        .values({ user_id: userId, schedule_id: null, [column]: id, at: next.at })
        .onConflict((conflict) => conflict.columns([column, "at"]).doNothing())
        .returning("run_at_id")
        .executeTakeFirst()
    if (!row) return NOTHING
    return { run: { run_id: row.run_at_id, device_id: ready.device_id, at: next.at }, changed: true }
}

/**
 * Plans one schedule in the caller's transaction, which holds the schedule's row lock from here on. Returns the new run,
 * to be queued after the commit, or null when there is nothing to queue (a schedule that will not run again is marked
 * completed).
 */
export async function planSchedule(trx: Transaction<Database>, userId: number, scheduleId: number, now = new Date()): Promise<QueuedRun | null> {
    return (await plan(trx, "contact", userId, scheduleId, now)).run
}

/** planSchedule, for a group's schedule. */
export async function planGroupSchedule(trx: Transaction<Database>, userId: number, groupScheduleId: number, now = new Date()): Promise<QueuedRun | null> {
    return (await plan(trx, "group", userId, groupScheduleId, now)).run
}

/** Plans every schedule that needs it, each in its own transaction, and returns the new runs. */
export async function planAll(now = new Date(), only: { userId?: number; deviceId?: number } = {}): Promise<QueuedRun[]> {
    let contacts = due(db, now).contact()
    let groups = due(db, now).group()
    if (only.userId !== undefined) {
        contacts = contacts.where("schedules.user_id", "=", only.userId)
        groups = groups.where("group_schedules.user_id", "=", only.userId)
    }
    if (only.deviceId !== undefined) {
        contacts = contacts.where("schedules.device_id", "=", only.deviceId)
        groups = groups.where("groups.device_id", "=", only.deviceId)
    }
    const found = [
        ...(await contacts.execute()).map((s) => ({ ...s, kind: "contact" as const })),
        ...(await groups.execute()).map((s) => ({ ...s, kind: "group" as const })),
    ]

    const runs: QueuedRun[] = []
    const changed = new Set<number>()
    for (const { kind, user_id, id } of found) {
        // One schedule that fails must never stop the planning (and sending) of everyone else's.
        try {
            const result = await db.transaction().execute((trx) => plan(trx, kind, user_id, id, now))
            if (result.run) runs.push(result.run)
            if (result.changed) changed.add(user_id)
        } catch (e) {
            console.error(`planner: ${kind === "group" ? "group " : ""}schedule ${id} failed:`, e)
            reportError(`planner, ${kind === "group" ? "group " : ""}schedule #${id}`, e)
        }
    }
    for (const user_id of changed) void notifyUser(user_id, "schedules")
    return runs
}
