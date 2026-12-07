import { beforeEach, expect, setDefaultTimeout, spyOn, test } from "bun:test"
import { db, type SentStatus } from "../db"
import { seedRun, seedSchedule } from "./test-seed"
import app from "./app"
import { checkHealth, resetHealth } from "./health"
import { ADMIN_QUEUE_LATE_MS, HEALTH_MISSED_MS, MISSED_LOOKBACK_MS, RUN_LATE_MS } from "./limits"

setDefaultTimeout(60_000)
const MIN = 60_000
const get = async (path: string) => {
    resetHealth()
    return app.request(path)
}
// Other tests leave pending runs behind that are long overdue, and results newer than the runs seeded here.
beforeEach(async () => {
    await db.deleteFrom("run_at").where("at", "<", new Date()).execute()
    await db.deleteFrom("sent").where("created_at", ">", new Date(Date.now() - 2 * MISSED_LOOKBACK_MS)).execute()
})

const LATE = ADMIN_QUEUE_LATE_MS + MIN
const ago = (ms: number) => new Date(Date.now() - ms)
/** The result of some other message, written `msAgo`, of a run due `dueAgo`. */
const result = async (status: SentStatus, msAgo: number, dueAgo = msAgo) => {
    const s = await seedSchedule()
    const run_at_id = await seedRun(s, ago(dueAgo))
    await db.insertInto("sent").values({ run_at_id, user_id: s.user_id, status, created_at: ago(msAgo) }).execute()
}
const overdue = async () => {
    const res = await get("/healthz/deep")
    const body = await res.json()
    if (res.status === 200) expect(body).toEqual({ ok: true })
    else expect([res.status, body]).toEqual([503, { ok: false, problem: "overdue_messages" }])
    return res.status === 503
}

test("/healthz answers while the process runs, without a redirect or a cached copy", async () => {
    const res = await get("/healthz")
    expect(res.status).toBe(200)
    expect(await res.text()).toBe("ok")
    expect(res.headers.get("cache-control")).toBe("no-store")
})

test("/healthz/deep: ok with a working database and nothing overdue", async () => {
    await seedSchedule({ runAt: ago(ADMIN_QUEUE_LATE_MS - MIN) }) // late, but not yet by enough
    await seedSchedule({ runAt: new Date(Date.now() + MIN) })
    expect(await overdue()).toBe(false)
})

for (const [what, status] of [["a sent message", "sent"], ["a failed one", "failed"]] as const)
    test(`health: a late pending run with no result since is overdue; with a newer result it is not (${what})`, async () => {
        await seedSchedule({ runAt: ago(LATE) })
        await result(status, LATE + MIN) // written before the run was due: says nothing about it
        expect(await overdue()).toBe(true)
        await result(status, MIN)
        expect(await overdue()).toBe(false)
    })

test("health: marking runs missed is not progress", async () => {
    await seedSchedule({ runAt: ago(LATE) })
    await result("missed", MIN)
    expect(await overdue()).toBe(true)
})

test("health: a late run with its own result, or older than the missed lookback, is not overdue", async () => {
    await result("failed", LATE)
    await seedSchedule({ runAt: ago(MISSED_LOOKBACK_MS + MIN) })
    expect(await overdue()).toBe(false)
})

test("health: one run waiting since after the last result is overdue, whatever older ones are pending", async () => {
    await seedSchedule({ runAt: ago(3 * LATE) })
    await result("sent", 2 * LATE)
    expect(await overdue()).toBe(false)
    await seedSchedule({ runAt: ago(LATE) })
    expect(await overdue()).toBe(true)
})

// A dead worker's runs stop counting as pending once the planner records them as missed.
test("health: a run recently recorded missed, with nothing sent or failed since it was due, is overdue", async () => {
    await result("sent", RUN_LATE_MS + 2 * MIN) // before the run was due
    await result("missed", MIN, RUN_LATE_MS + MIN)
    expect(await overdue()).toBe(true)
})

for (const status of ["sent", "failed"] as const)
    test(`health: a missed run is not a problem once a ${status} result was written after it was due`, async () => {
        await result("missed", MIN, RUN_LATE_MS + 3 * MIN)
        expect(await overdue()).toBe(true)
        await result(status, 2 * MIN) // after the run was due, before it was recorded as missed
        expect(await overdue()).toBe(false)
    })

test("health: a run recorded missed longer ago than HEALTH_MISSED_MS is not a problem any more", async () => {
    await result("missed", HEALTH_MISSED_MS + MIN, HEALTH_MISSED_MS + RUN_LATE_MS + 2 * MIN)
    expect(await overdue()).toBe(false)
    await result("missed", HEALTH_MISSED_MS - MIN, HEALTH_MISSED_MS + RUN_LATE_MS)
    expect(await overdue()).toBe(true)
})

test("a database that fails or does not answer is a problem", async () => {
    const logged = spyOn(console, "error").mockImplementation(() => {})
    try {
        resetHealth()
        expect(await checkHealth({ overdue: async () => { throw new Error("down") } })).toBe("database")
        resetHealth()
        expect(await checkHealth({ overdue: () => new Promise<boolean>(() => {}), timeoutMs: 20 })).toBe("database")
        expect(logged).toHaveBeenCalledTimes(2)
    } finally {
        logged.mockRestore()
    }
})

test("the answer is reused for a while, so a public URL cannot hammer the database", async () => {
    resetHealth()
    let asked = 0
    const overdue = async () => (asked++, false)
    await checkHealth({ overdue, now: 1000 })
    await checkHealth({ overdue, now: 2000 })
    expect(asked).toBe(1)
    await checkHealth({ overdue, now: 60_000 })
    expect(asked).toBe(2)
})
