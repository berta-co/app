import { expect, setDefaultTimeout, test } from "bun:test"
import { db } from "../db"
import { setPushSpy } from "../src/push"
import { seedRun, seedSchedule } from "../src/test-seed"
import { run } from "./send"

setDefaultTimeout(60_000)
const MIN = 60_000

test("run(): plans, marks a run 2 h old missed and enqueues only the pending runs", async () => {
    const received: { run_id: number; device_id: number; at: string }[] = []
    const server = Bun.serve({
        port: 0,
        fetch: async (r) => {
            const { messages } = (await r.json()) as { messages: typeof received }
            received.push(...messages)
            return Response.json({ accepted: messages.length, duplicates: 0 })
        },
    })
    const now = new Date()
    const at = (minutes: number) => new Date(now.getTime() + minutes * MIN)
    // Not planned yet: one starts within the window, one beyond it.
    const soon = await seedSchedule({ dtstart: at(3) })
    const far = await seedSchedule({ dtstart: at(3 * 60) })
    // Runs of a completed schedule, so the planner adds none to it.
    const done = await seedSchedule()
    await db.updateTable("schedules").set({ completed: true }).where("schedule_id", "=", done.schedule_id).execute()
    const old = await seedRun(done, at(-120))
    const late = await seedRun(done, at(-30))
    const sent = await seedRun(done, at(-10))
    await db.insertInto("sent").values({ run_at_id: sent, user_id: done.user_id, status: "sent" }).execute()
    const pushes: number[] = []
    setPushSpy((user_id) => void pushes.push(user_id))

    let stats
    try {
        stats = await run(now, { baseUrl: `http://localhost:${server.port}` })
    } finally {
        server.stop(true)
        setPushSpy(null)
    }

    const runOf = (schedule_id: number) => db.selectFrom("run_at").select(["run_at_id", "at"]).where("schedule_id", "=", schedule_id).executeTakeFirstOrThrow()
    const planned = await runOf(soon.schedule_id)
    const beyond = await runOf(far.schedule_id)
    const got = (id: number) => received.filter((m) => m.run_id === id)
    expect(got(planned.run_at_id)).toEqual([{ run_id: planned.run_at_id, device_id: soon.device_id, at: planned.at.toISOString() }])
    expect(got(late)).toEqual([{ run_id: late, device_id: done.device_id, at: at(-30).toISOString() }])
    for (const id of [beyond.run_at_id, old, sent]) expect(got(id)).toEqual([])
    expect(await db.selectFrom("sent").select("status").where("run_at_id", "=", old).executeTakeFirst()).toEqual({ status: "missed" })
    expect(pushes).toContain(done.user_id)

    expect(stats.planned).toBeGreaterThanOrEqual(2)
    expect(stats.missed).toBeGreaterThanOrEqual(1)
    expect(stats).toMatchObject({ due: received.length, accepted: received.length, duplicates: 0 })
})
