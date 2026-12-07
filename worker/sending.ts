// The worker's sending as a whole: the queue of runs, what is loaded into it, and how it stops. Apart from worker/wa.ts,
// which starts servers, so that it can be tested.
import { reportError } from "../src/discord"
import { SHUTDOWN_DRAIN_MS, SHUTDOWN_STEP_MS } from "../src/limits"
import { planAll } from "../src/planning"
import { pendingRuns, type QueuedRun } from "../src/runs"
import { makeProcessRun, SendError, type SendText } from "./process-run"
import { RunQueue } from "./run-queue"

type Deps = {
    /** The send lock (worker/leader.ts). */
    leader: { readonly held: boolean; whenHeld(): Promise<void>; release(): Promise<void> }
    connect: (device_id: number) => Promise<void>
    send: SendText
    /** Resolves when the WhatsApp keys are written (worker/authstate.ts). */
    saveKeys: () => Promise<void>
    /** Closes the WhatsApp connections. */
    closeAll: () => void
    gapMs?: () => number
    drainMs?: number
}

/** Logs and reports instead of throwing: nothing waits for these, and the planner repeats what was not queued. */
const guard = async (what: string, work: () => Promise<unknown>) => {
    try {
        await work()
    } catch (e) {
        console.error(`worker: ${what} failed:`, e)
        reportError(`worker ${what}`, e)
    }
}

export function makeSending({ leader, connect, send, saveKeys, closeAll, gapMs, drainMs = SHUTDOWN_DRAIN_MS }: Deps) {
    /** Set once the drain is over: a run still in progress then must not reach WhatsApp. */
    let closed = false
    // The queue's gate is asked before a run starts; the lock can be lost, and the drain end, while it connects. The error
    // is retryable: the run stays pending, for the worker that holds the lock.
    const assertMaySend = () => {
        if (closed || !leader.held) throw new SendError("not_sending", "this worker may no longer send", true)
    }

    const queue = new RunQueue(
        makeProcessRun({
            connect: async (device_id) => {
                assertMaySend()
                await connect(device_id)
            },
            send: async (...message) => {
                assertMaySend()
                return send(...message)
            },
        }),
        {
            gate: () => leader.whenHeld(),
            gapMs,
            onError: (runId, e) => {
                // Expected around a deploy or a lost lock: the run stays pending for the worker that holds it.
                if (e instanceof SendError && e.code === "not_sending") return console.log(`worker: run ${runId} not sent: ${e.message}`)
                console.error(`worker: run ${runId} failed:`, e)
                reportError("worker queue", e)
            },
        },
    )

    /** Queues runs and returns how many the queue took (not one being processed, nor any once stopping). */
    const push = (runs: QueuedRun[]) => runs.filter((run) => queue.push(run)).length

    const loadPending = async (only?: Parameters<typeof pendingRuns>[1]) => void push(await pendingRuns(new Date(), only))

    return {
        push,
        /** Runs waiting or being processed. */
        get size() {
            return queue.size
        },
        /** Queues the pending runs: the queue is in memory, so after a start, a deploy or a lost lock it is filled from the database. */
        load: (only?: Parameters<typeof pendingRuns>[1]) => guard("load of pending runs", () => loadPending(only)),
        /** A device was paired: plans its schedules and queues their runs (docs/scheduling.md, "Device Logged Out"). */
        paired: (deviceId: number) =>
            guard("planning after a pairing", async () => {
                await planAll(new Date(), { deviceId })
                await loadPending({ deviceId })
            }),
        /**
         * Starts no other send, waits for those in progress, saves the keys, closes the connections and only then releases
         * the lock. Returns how many runs were still in progress.
         */
        async stop(): Promise<number> {
            const left = await queue.drain(drainMs)
            closed = true
            const step = (what: string, work: () => Promise<void>) => Promise.race([guard(what, work), Bun.sleep(SHUTDOWN_STEP_MS)])
            await step("saving the keys", saveKeys)
            closeAll()
            await step("saving the keys", saveKeys) // what closing wrote
            await step("releasing the send lock", () => leader.release())
            return left
        },
    }
}
