// The send job, scheduled by DigitalOcean (app.yml) every SEND_JOB_INTERVAL_MS: `bun job/send.ts`. One-shot.
// The planner (docs/scheduling.md): plans the schedules without a future run, records as missed the runs too late to be
// sent, then hands the pending runs to the WA worker's queue. Pushing a run again is harmless, so doing it every time is
// how a failed push, a try that failed before sending or a restarted worker is caught up with.
import { sql } from "kysely"
import { db } from "../db"
import { beat } from "../src/heartbeat"
import { runJob } from "../src/job"
import { planAll } from "../src/planning"
import { markMissed, pendingRuns } from "../src/runs"
import { enqueue } from "../src/worker-client"

const LOCK_KEY = 7001

export async function run(now = new Date(), opts: { baseUrl?: string } = {}) {
    const planned = (await planAll(now)).length
    const missed = await markMissed(now)
    const due = await pendingRuns(now)
    const { accepted, duplicates } = await enqueue(due, opts)
    return { planned, missed, due: due.length, accepted, duplicates }
}

if (import.meta.main) {
    // Session-level advisory lock on a dedicated connection, so a slow run never overlaps the next one.
    await runJob("send", () =>
        db.connection().execute(async (conn) => {
            const { rows } = await sql<{ ok: boolean }>`select pg_try_advisory_lock(${LOCK_KEY}) as ok`.execute(conn)
            if (!rows[0]?.ok) return "the previous run is still active, skipped"
            try {
                const stats = await run()
                await beat() // the dead man's switch (docs/monitoring.md)
                return stats
            } finally {
                await sql`select pg_advisory_unlock(${LOCK_KEY})`.execute(conn)
            }
        }),
    )
}
