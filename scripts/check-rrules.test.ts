import { expect, test } from "bun:test"
import { db } from "../db"
import { seedSchedule } from "../src/test-seed"
import { findBadRules } from "./check-rrules"

test("lists the open schedules whose rule cannot work, and changes nothing", async () => {
    const dtstart = "2031-05-05T09:00:00"
    const unreadable = await seedSchedule({ dtstart, rrule: "FREQ=DAILY;BYSETPOS=1" })
    const never = await seedSchedule({ dtstart, rrule: "FREQ=DAILY;BYMONTH=2;BYMONTHDAY=30" })
    const fine = await seedSchedule({ dtstart, rrule: "FREQ=YEARLY" })
    const ended = await seedSchedule({ dtstart: "2020-01-01T09:00:00", rrule: "FREQ=DAILY;COUNT=1" })
    const done = await seedSchedule({ dtstart, rrule: "FREQ=DAILY;BYSETPOS=1" })
    await db.updateTable("schedules").set({ completed: true }).where("schedule_id", "=", done.schedule_id).execute()

    const mine = new Set([unreadable, never, fine, ended, done].map((s) => s.schedule_id))
    const bad = (await findBadRules()).filter((b) => mine.has(b.schedule_id))
    expect(bad.map((b) => b.schedule_id)).toEqual([unreadable.schedule_id, never.schedule_id])
    expect(bad[0]).toMatchObject({ user_id: unreadable.user_id, rrule: "FREQ=DAILY;BYSETPOS=1" })
    expect(bad[0]!.reason).toContain("BYSETPOS")
    expect(bad[1]!.reason).toBe("no date found")
    const open = await db.selectFrom("schedules").select("completed").where("schedule_id", "in", [unreadable.schedule_id, never.schedule_id]).execute()
    expect(open.map((s) => s.completed)).toEqual([false, false])
    // so that later planner runs in this test database have nothing to alert about
    await db.updateTable("schedules").set({ completed: true }).where("schedule_id", "in", [...mine]).execute()
})
