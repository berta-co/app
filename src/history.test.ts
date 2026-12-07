// The history of past messages (get_usage): the results in `sent`, joined to their runs.
import { expect, test } from "bun:test"
import { db, type SentStatus } from "../db"
import { deleteSchedule, getUsageHistory } from "./api"
import { USAGE_PAGE_SIZE } from "./limits"
import { recordResult } from "./runs"
import { seedOneTime, seedRun, seedSchedule } from "./test-seed"
import { spendCredits } from "./test-util"

type Schedule = Awaited<ReturnType<typeof seedSchedule>>

const MIN = 60_000
const at = (minutesAgo: number) => new Date(Date.now() - minutesAgo * MIN)
/** A run of the schedule, `minutesAgo`, with its result written then. */
const result = async (s: Schedule, status: SentStatus, minutesAgo: number) => {
    const when = at(minutesAgo)
    const run_id = await seedRun(s, when)
    await db.insertInto("sent").values({ run_at_id: run_id, user_id: s.user_id, status, created_at: when }).execute()
    return { run_id, when }
}
const items = async (user_id: number) => (await getUsageHistory(user_id, {})).items

test("an item has the run, its schedule, the result and the message as sent", async () => {
    const s = await seedSchedule()
    await db.updateTable("schedules").set({ title: "Birthday" }).where("schedule_id", "=", s.schedule_id).execute()
    const when = at(5)
    const run_id = await seedRun(s, when)
    await recordResult({ run_id, user_id: s.user_id }, { status: "sent", recipient_name: "Ann As Sent", recipient_phone: "972500000000", body: "Hi Ann" })

    const [item] = await items(s.user_id)
    expect(item).toEqual({
        run_id,
        schedule_id: s.schedule_id,
        group_schedule_id: null,
        title: "Birthday",
        contact_name: "Ann As Sent",
        status: "sent",
        body: "Hi Ann",
        error: null,
        scheduled_for: when,
        sent_at: item!.created_at,
        created_at: expect.any(Date),
    })
})

test("a run with no recipient or body (failed before sending, or missed) shows the contact's name, and no send time", async () => {
    const s = await seedSchedule()
    const missed = await result(s, "missed", 10)
    const failed = await seedRun(s, at(5))
    await recordResult({ run_id: failed, user_id: s.user_id }, { status: "failed", error: "out of credits" })

    expect(await items(s.user_id)).toMatchObject([
        { run_id: failed, status: "failed", error: "out of credits", contact_name: "Ann Lee", body: null, sent_at: null },
        { run_id: missed.run_id, status: "missed", error: null, contact_name: "Ann Lee", body: null, sent_at: null, scheduled_for: missed.when },
    ])
})

test("a one-time message is listed without a schedule; pending runs are not listed", async () => {
    const s = await seedSchedule()
    await seedRun(s, at(1))
    const run_id = await seedOneTime(s, { body: "Now {{name}}" })
    await recordResult({ run_id, user_id: s.user_id }, { status: "failed", error: "rejected: no" })

    expect(await getUsageHistory(s.user_id, {})).toMatchObject({ total: 1, items: [{ run_id, schedule_id: null, title: null, contact_name: "Ann Lee", body: "Now {{name}}" }] })
})

test("history hides a deleted schedule's rows but the balance keeps them", async () => {
    const s = await seedSchedule()
    const other = await seedSchedule({ user_id: s.user_id })
    await result(s, "sent", 10)
    const kept = await result(other, "sent", 5)
    // A spend with no run at all (an old one, moved over without its message) is charged and not listed.
    await spendCredits(s.user_id, 1)
    const before = (await getUsageHistory(s.user_id, {})).usage

    await deleteSchedule(s.user_id, { schedule_id: s.schedule_id })

    const after = await getUsageHistory(s.user_id, {})
    expect(after.items.map((i) => i.run_id)).toEqual([kept.run_id])
    expect([after.total, after.pages]).toEqual([1, 1])
    expect(after.usage.credits).toEqual(before.credits)
    expect(after.usage.credits.sent).toBe(3)
    expect(after.usage.daily_messages.used).toBe(3)
})

test("history is the user's own, newest result first, one page at a time", async () => {
    const s = await seedSchedule()
    const stranger = await seedSchedule()
    await result(stranger, "sent", 1)
    const ids: number[] = []
    for (let i = 0; i <= USAGE_PAGE_SIZE; i++) ids.push((await result(s, "sent", i + 1)).run_id)

    expect((await items(s.user_id)).map((i) => i.run_id)).toEqual(ids.slice(0, USAGE_PAGE_SIZE))
    expect(await getUsageHistory(s.user_id, { page: 2 })).toMatchObject({ total: USAGE_PAGE_SIZE + 1, pages: 2, items: [{ run_id: ids.at(-1)! }] })
})
