// The WA worker's in-memory queue of runs (docs/scheduling.md, "Queue rules"). The database is the source of truth: this
// only calls `process` for a run at its time. What is lost here, the planner pushes again.
import { reportError } from "../src/discord"
import { MAX_SESSIONS, SEND_GAP_MS } from "../src/limits"
import type { QueuedRun } from "../src/runs"

type Options = {
    /** Awaited before each run: the worker only sends while it holds the send lock (worker/leader.ts). A run whose gate fails is dropped. */
    gate?: () => Promise<void>
    /** Pause of a device after each of its runs (spreads bursts from one number). */
    gapMs?: () => number
    /** How many devices can be in `process` at once. */
    maxSending?: number
    onError?: (runId: number, e: unknown) => void
}

/** The longest delay a timer takes: a longer one fires at once. */
const MAX_TIMER_MS = 2 ** 31 - 1

export class RunQueue {
    /** The runs not yet in `process`, one per run_id; `timer` is set until the run is due. */
    private waiting = new Map<number, { run: QueuedRun; timer?: ReturnType<typeof setTimeout> }>()
    /** Per device, its due runs by run_id. A device with none has no entry. */
    private due = new Map<number, Map<number, QueuedRun>>()
    /** The devices that have a `serve` loop: running or pausing. */
    private serving = new Set<number>()
    private processing = new Set<number>()
    /** The runs in `process`, for `drain`. */
    private active = new Set<Promise<void>>()
    private freeSlots: number
    private slotWaiters: (() => void)[] = []
    /** Releases (on stop) what waits at the gate, for a slot or for the end of a pause. */
    private releases = new Set<() => void>()
    private stopped = false
    private gate: () => Promise<void>
    private gapMs: () => number
    private onError: (runId: number, e: unknown) => void

    constructor(
        private process: (runId: number) => Promise<void>,
        opts: Options = {},
    ) {
        this.gate = opts.gate ?? (() => Promise.resolve())
        this.gapMs = opts.gapMs ?? (() => SEND_GAP_MS.min + Math.random() * SEND_GAP_MS.jitter)
        this.freeSlots = opts.maxSending ?? MAX_SESSIONS
        this.onError = opts.onError ??
            ((runId, e) => {
                console.error(`worker: run ${runId} failed:`, e)
                reportError("worker queue", e)
            })
    }

    /** Runs waiting or being processed. */
    get size() {
        return this.waiting.size + this.processing.size
    }

    /**
     * Queues a run, replacing a waiting one of the same id. Returns false while that run is processing, once stopped, or
     * (reported) if its time is not a date: it would count as due at once.
     */
    push(run: QueuedRun): boolean {
        if (this.stopped || this.processing.has(run.run_id)) return false
        if (Number.isNaN(run.at.getTime())) {
            this.report(run.run_id, new Error(`run ${run.run_id} has an invalid time`))
            return false
        }
        this.remove(run.run_id)
        this.arm(run)
        return true
    }

    private arm(run: QueuedRun) {
        const delay = run.at.getTime() - Date.now()
        if (delay > 0) {
            // Armed again when it fires, until the time has come.
            this.waiting.set(run.run_id, { run, timer: setTimeout(() => this.arm(run), Math.min(delay, MAX_TIMER_MS)) })
            return
        }
        this.waiting.set(run.run_id, { run })
        let list = this.due.get(run.device_id)
        if (!list) this.due.set(run.device_id, (list = new Map()))
        list.set(run.run_id, run)
        if (!this.serving.has(run.device_id)) void this.serve(run.device_id)
    }

    private remove(runId: number) {
        const entry = this.waiting.get(runId)
        if (!entry) return
        clearTimeout(entry.timer)
        this.waiting.delete(runId)
        const list = this.due.get(entry.run.device_id)
        list?.delete(runId)
        if (list && !list.size) this.due.delete(entry.run.device_id)
    }

    /** One device's loop, for as long as it has due runs. */
    private async serve(deviceId: number) {
        this.serving.add(deviceId)
        while (this.due.has(deviceId)) {
            await this.takeSlot()
            let ran: boolean
            try {
                ran = await this.runNext(deviceId)
            } finally {
                this.freeSlot()
            }
            // Without the slot: a pausing device does not hold back the others.
            if (ran) await this.pause()
        }
        this.serving.delete(deviceId)
    }

    /** Processes the device's oldest due run, once the gate lets it. Returns false if there was nothing to run. */
    private async runNext(deviceId: number): Promise<boolean> {
        let closed: { error: unknown } | undefined
        try {
            await this.unlessStopped(this.gate())
        } catch (error) {
            closed = { error }
        }
        if (this.stopped) return false
        // Chosen only now: while this waited, runs may have been replaced or added.
        let next: QueuedRun | undefined
        for (const run of this.due.get(deviceId)?.values() ?? [])
            if (!next || (run.at.getTime() - next.at.getTime() || run.run_id - next.run_id) < 0) next = run
        if (!next) return false
        this.remove(next.run_id)
        if (closed) {
            // Dropped like a run that threw, so that a broken gate is not asked again and again for the same one.
            this.report(next.run_id, closed.error)
            return true
        }
        const attempt = this.attempt(next.run_id)
        this.active.add(attempt)
        try {
            await attempt
        } finally {
            this.active.delete(attempt)
        }
        return true
    }

    private async attempt(runId: number) {
        this.processing.add(runId)
        try {
            await this.process(runId)
        } catch (e) {
            // Dropped: the planner pushes it again while it is pending.
            this.report(runId, e)
        } finally {
            this.processing.delete(runId)
        }
    }

    /** `onError`, which must not break the device's loop. */
    private report(runId: number, e: unknown) {
        try {
            this.onError(runId, e)
        } catch (failure) {
            console.error(`worker: reporting the error of run ${runId} failed:`, failure, e)
        }
    }

    private takeSlot(): Promise<void> {
        if (this.stopped) return Promise.resolve()
        if (this.freeSlots > 0) {
            this.freeSlots--
            return Promise.resolve()
        }
        return new Promise((r) => this.slotWaiters.push(r))
    }

    /** Hands the slot to the device that has waited longest. */
    private freeSlot() {
        const next = this.slotWaiters.shift()
        if (next) next()
        else this.freeSlots++
    }

    /** Waits for `p`, or until the queue stops. */
    private async unlessStopped(p: Promise<void>) {
        if (this.stopped) return
        let release!: () => void
        const released = new Promise<void>((r) => (release = r))
        this.releases.add(release)
        await Promise.race([p, released])
        this.releases.delete(release)
    }

    private async pause() {
        const gap = this.gapMs()
        if (gap <= 0) return
        let timer: ReturnType<typeof setTimeout> | undefined
        await this.unlessStopped(new Promise<void>((r) => (timer = setTimeout(r, gap))))
        clearTimeout(timer)
    }

    /**
     * Stops, then waits up to `timeoutMs` for the runs in progress (a message sent but not yet recorded would be sent
     * again after a restart). Returns how many are still in progress. What had not started stays in the database.
     */
    async drain(timeoutMs: number): Promise<number> {
        this.stop()
        let timer: ReturnType<typeof setTimeout> | undefined
        await Promise.race([Promise.all(this.active), new Promise<void>((r) => (timer = setTimeout(r, timeoutMs)))])
        clearTimeout(timer)
        return this.active.size
    }

    /** Forgets the waiting runs and starts no other. The runs in progress go on. */
    stop() {
        this.stopped = true
        for (const { timer } of this.waiting.values()) clearTimeout(timer)
        this.waiting.clear()
        this.due.clear()
        for (const release of this.releases) release()
        for (const release of this.slotWaiters.splice(0)) release()
    }
}
