// Handing runs to the WA worker's queue right after a write. The send job pushes every pending run as well (job/send.ts),
// so a push that fails here only delays the message. Pushing a run twice is harmless.
import { reportError } from "./discord"
import { LOOKAHEAD_MS } from "./limits"
import type { QueuedRun } from "./runs"
import { enqueue } from "./worker-client"

type Enqueue = (runs: QueuedRun[]) => unknown

let injected: Enqueue | null = null

/** Test hook: inject the enqueue (null restores the default, which queues nothing under NODE_ENV=test). */
export const setEnqueue = (f: Enqueue | null) => void (injected = f)

/** Queues those of these runs that are due within LOOKAHEAD_MS. Call it after the commit; it never throws or blocks. */
export function queueRuns(runs: QueuedRun[]): void {
    const to = injected ?? (process.env.NODE_ENV === "test" ? null : enqueue)
    const until = Date.now() + LOOKAHEAD_MS
    const soon = runs.filter((run) => run.at.getTime() <= until)
    if (!to || !soon.length) return
    void Promise.resolve()
        .then(() => to(soon))
        .catch((e) => {
            console.error(`dispatch: queueing ${soon.length} run(s) failed, the send job will retry:`, e)
            // Only a deployed component knows where the worker is (app.yml): a local script cannot reach it.
            if (process.env.WORKER_URL) reportError("queueing after a write", e)
        })
}
