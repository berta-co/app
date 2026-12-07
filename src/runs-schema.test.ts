import { expect, test } from "bun:test"
import { db, type SentStatus } from "../db"
import { DAILY_WINDOW_MS, FREE_CREDITS, RUNWAY_WINDOW_DAYS } from "./limits"
import { getUsage } from "./quota"
import { getRunway } from "./runway"
import { seedRun, seedSchedule } from "./test-seed"
import { spendCredits } from "./test-util"

/** A run of the schedule with its result, both `msAgo` ago. */
const result = async (s: { user_id: number; schedule_id: number }, status: SentStatus, msAgo: number) => {
    const at = new Date(Date.now() - msAgo)
    const run_at_id = await seedRun(s, at)
    await db.insertInto("sent").values({ run_at_id, user_id: s.user_id, status, created_at: at }).execute()
}

test("credits and the daily limit count sent runs, not failed or missed ones", async () => {
    const s = await seedSchedule()
    const before = (await getUsage(s.user_id)).credits.balance
    for (const [i, status] of (["sent", "failed", "missed"] as const).entries()) {
        const run_at_id = await seedRun(s, new Date(Date.now() - i * 1000))
        await db.insertInto("sent").values({ run_at_id, user_id: s.user_id, status }).execute()
    }
    const usage = await getUsage(s.user_id)
    expect(usage.credits.balance).toBe(before - 1)
    expect(usage.daily_messages.used).toBe(1)
})

test("a sent row outlives its schedule", async () => {
    const s = await seedSchedule()
    const run_at_id = await seedRun(s, new Date())
    await db.insertInto("sent").values({ run_at_id, user_id: s.user_id, status: "sent" }).execute()
    await db.deleteFrom("schedules").where("schedule_id", "=", s.schedule_id).execute()
    expect(await db.selectFrom("run_at").selectAll().where("run_at_id", "=", run_at_id).execute()).toEqual([])
    expect(await db.selectFrom("sent").selectAll().where("run_at_id", "=", run_at_id).execute()).toHaveLength(1)
})

test("each sent row counts within its window, with or without a run", async () => {
    const s = await seedSchedule()
    await spendCredits(s.user_id, 2)
    await result(s, "sent", 60_000)
    await result(s, "sent", DAILY_WINDOW_MS + 60_000)
    await result(s, "sent", (RUNWAY_WINDOW_DAYS + 1) * 86_400_000)

    const usage = await getUsage(s.user_id)
    expect(usage.credits).toMatchObject({ balance: FREE_CREDITS - 5, sent: 5 })
    expect(usage.daily_messages.used).toBe(3)
    expect(await getRunway(s.user_id)).toMatchObject({ balance: FREE_CREDITS - 5, sent_30d: 4 })
})
