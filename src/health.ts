// Health checks (docs/monitoring.md). /healthz: this process answers, nothing else, so a database outage never makes the
// platform restart it. /healthz/deep: for an external uptime check, is the database answering and is the sending keeping up.
import { Hono } from "hono"
import { sql } from "kysely"
import { db } from "../db"
import { ADMIN_QUEUE_LATE_MS, HEALTH_CACHE_MS, HEALTH_MISSED_MS, HEALTH_TIMEOUT_MS, MISSED_LOOKBACK_MS } from "./limits"
import { hasResult } from "./runs"

export type Problem = "database" | "overdue_messages"

/**
 * True when no message was sent, or failed, since one that should have gone out was due: the worker is down, stuck or
 * cannot record. That message is either still pending and as late as the admin panel's "late", or was recorded missed in
 * the last HEALTH_MISSED_MS (the planner does that after an hour, so a dead worker's runs stop being pending). While
 * results keep coming, a late run is only waiting its turn, or for a device that cannot connect.
 */
async function hasOverdue() {
    const now = Date.now()
    const row = await db
        .selectFrom("run_at")
        .select("run_at_id")
        .where("at", "<", new Date(now - ADMIN_QUEUE_LATE_MS))
        .where("at", ">", sql<Date>`coalesce((select max(created_at) from sent where status in ('sent', 'failed')), '-infinity')`)
        .where(({ eb, and, or, not, exists, selectFrom }) =>
            or([
                and([eb("at", ">=", new Date(now - MISSED_LOOKBACK_MS)), not(hasResult)]),
                exists(
                    selectFrom("sent")
                        .select("sent.run_at_id")
                        .whereRef("sent.run_at_id", "=", "run_at.run_at_id")
                        .where("sent.status", "=", "missed")
                        .where("sent.created_at", ">=", new Date(now - HEALTH_MISSED_MS)),
                ),
            ]),
        )
        .limit(1)
        .executeTakeFirst()
    return !!row
}

type Options = { overdue?: () => Promise<boolean>; timeoutMs?: number; now?: number }

let last: { at: number; answer: Promise<Problem | null> } | null = null

/** Test hook: forget the cached answer. */
export const resetHealth = () => void (last = null)

async function ask(overdue: () => Promise<boolean>, timeoutMs: number): Promise<Problem | null> {
    let timer: ReturnType<typeof setTimeout> | undefined
    const timeout = new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new Error("database did not answer")), timeoutMs)))
    try {
        return (await Promise.race([overdue(), timeout])) ? "overdue_messages" : null
    } catch (e) {
        console.error("health check:", e instanceof Error ? e.message : e)
        return "database"
    } finally {
        clearTimeout(timer)
    }
}

/** What is wrong, or null. One query serves every request of HEALTH_CACHE_MS. */
export function checkHealth({ overdue = hasOverdue, timeoutMs = HEALTH_TIMEOUT_MS, now = Date.now() }: Options = {}): Promise<Problem | null> {
    if (!last || now - last.at >= HEALTH_CACHE_MS) last = { at: now, answer: ask(overdue, timeoutMs) }
    return last.answer
}

export const health = new Hono()
    .use(async (c, next) => {
        await next()
        c.header("Cache-Control", "no-store")
    })
    .get("/", (c) => c.text("ok"))
    .get("/deep", async (c) => {
        const problem = await checkHealth()
        return problem ? c.json({ ok: false, problem }, 503) : c.json({ ok: true })
    })
