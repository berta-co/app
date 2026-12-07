// Read-only: lists the open schedules whose rule src/rrule.ts rejects or finds no date for. Planning (src/planning.ts)
// would stop these, so run it before deploying a change to what is supported: `bun scripts/check-rrules.ts`.
import { db } from "../db"
import { nextOccurrence } from "../src/rrule"

export async function findBadRules(now = new Date()) {
    const rows = await db
        .selectFrom("schedules")
        .innerJoin("users", "users.user_id", "schedules.user_id")
        .select(["schedules.schedule_id", "schedules.user_id", "schedules.dtstart", "schedules.rrule", "users.timezone"])
        .where("schedules.completed", "=", false)
        .orderBy("schedules.schedule_id")
        .execute()
    const groups = await db
        .selectFrom("group_schedules")
        .innerJoin("users", "users.user_id", "group_schedules.user_id")
        .select(["group_schedules.group_schedule_id as schedule_id", "group_schedules.user_id", "group_schedules.dtstart", "group_schedules.rrule", "users.timezone"])
        .where("group_schedules.completed", "=", false)
        .orderBy("group_schedules.group_schedule_id")
        .execute()
    return [...rows.map((r) => ({ ...r, group: false })), ...groups.map((r) => ({ ...r, group: true }))].flatMap(({ schedule_id, user_id, dtstart, rrule, timezone, group }) => {
        const next = nextOccurrence(dtstart, rrule, timezone, now, true)
        if (next.status === "found" || next.status === "ended") return []
        return [{ schedule_id, ...(group ? { group } : {}), user_id, rrule, reason: next.status === "invalid" ? next.error : "no date found" }]
    })
}

if (import.meta.main) {
    const bad = await findBadRules()
    for (const b of bad) console.log(`${b.group ? "group schedule" : "schedule"} #${b.schedule_id} (user #${b.user_id}) ${b.rrule}: ${b.reason}`)
    console.log(`${bad.length} schedule${bad.length === 1 ? "" : "s"} with a bad rule`)
    process.exit(0)
}
