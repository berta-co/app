// The body of /v1/enqueue. Runs are checked one by one: a bad one is skipped and reported, never the reason that
// everyone else's runs in the same request are refused.
import { z } from "zod"
import { WORKER_MAX_MESSAGES } from "../src/limits"
import type { QueuedRun } from "../src/runs"

const run = z.object({
    run_id: z.number().int().positive(),
    device_id: z.number().int().positive(),
    // A full ISO time with its zone: anything looser could be read as another moment, and sent early.
    at: z.iso.datetime({ offset: true }).transform((at) => new Date(at)),
})

const body = z.object({ messages: z.array(z.unknown()).max(WORKER_MAX_MESSAGES) })

/** Null if the body is not a list at all. `rejected` names ids and fields only (it goes to the logs and Discord). */
export function parseEnqueue(input: unknown) {
    const outer = body.safeParse(input)
    if (!outer.success) return null
    const runs: QueuedRun[] = []
    const rejected: { run_id: number | "?"; reason: string }[] = []
    for (const raw of outer.data.messages) {
        const parsed = run.safeParse(raw)
        if (parsed.success) runs.push(parsed.data)
        else {
            const id = (raw as { run_id?: unknown } | null)?.run_id
            rejected.push({ run_id: typeof id === "number" ? id : "?", reason: parsed.error.issues.map((i) => `${i.path.join(".") || "message"}: ${i.message}`).join("; ") })
        }
    }
    return { runs, rejected }
}
