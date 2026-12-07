// What the worker does when a run's time comes (docs/scheduling.md, "when message exit the queue"): check it, build the
// message, connect the device, send, record the result.
import { reportError } from "../src/discord"
import { MEDIA_FETCH_TIMEOUT_MS, RECORD_RETRY_MS } from "../src/limits"
import { space } from "../src/media"
import { pauseAll } from "../src/pause"
import { getBalance } from "../src/quota"
import { recordResult, type Outcome } from "../src/runs"
import { resolve, shouldSend, type Run } from "../src/should-send"
import { withTimeout } from "./timeout"

/** A send failure with a stable code. `retryable` = the message was certainly not sent and may work later. */
export class SendError extends Error {
    constructor(
        readonly code: string,
        message: string,
        readonly retryable: boolean,
    ) {
        super(message)
    }
}

/** Sends `text` (or, with `image`, the image captioned by `text`) and returns WhatsApp's message id. */
export type SendText = (device_id: number, to: string, text: string, image?: Uint8Array) => Promise<string>

/** The image to send. A fetch that fails or does not answer may work later (retryable); an object that is gone never will. */
export async function fetchImage(key: string, timeoutMs: number = MEDIA_FETCH_TIMEOUT_MS): Promise<Uint8Array> {
    const unavailable = (why: string) => new SendError("media_unavailable", why, true)
    const fetched = await withTimeout(space.get(key), timeoutMs, () => unavailable("the image store did not answer in time")).catch((e) => {
        throw e instanceof SendError ? e : unavailable(e instanceof Error ? e.message : String(e))
    })
    if (!fetched) throw new SendError("media_missing", "image not found", false)
    return fetched
}

/** The errors before a send that no later try can get past. */
const FINAL_BEFORE_SEND = new Set(["device_unpaired", "media_missing"])

/** The error as stored with a failed run. Never throws, whatever was thrown: after a send, a result must come of it. */
function describe(e: unknown): string {
    let text = "unknown error"
    try {
        text = e instanceof SendError ? `${e.code}: ${e.message}` : `internal: ${e instanceof Error ? e.message : String(e)}`
    } catch {
        text = `internal: ${text}`
    }
    // PostgreSQL stores no NUL: the write would fail for ever.
    return text.replaceAll("\0", "")
}

/**
 * Writes a run's result, however long it takes. The run has been tried and is still pending: giving up would send it
 * again later. Meanwhile this holds up the device's queue, so a database that cannot be written to stops the sending
 * after one message per device. Only a restart forgets it (the accepted risk of a crash).
 */
async function persist(run: Run, outcome: Outcome, waits: readonly number[]): Promise<void> {
    for (let failures = 0; ; failures++) {
        try {
            return await recordResult(run, outcome)
        } catch (e) {
            console.error(`worker: recording the result of run ${run.run_id} failed (not sending it again):`, e)
            reportError("worker cannot record a send result (not resending, retrying)", e)
            await Bun.sleep(waits[Math.min(failures, waits.length - 1)] ?? RECORD_RETRY_MS[0])
        }
    }
}

type Deps = {
    /** Resolves once the device's connection is open. Must settle in bounded time, and so must `send`. */
    connect: (device_id: number) => Promise<void>
    send: SendText
    retryMs?: readonly number[]
    mediaTimeoutMs?: number
}

/**
 * Processes one run of the queue (worker/run-queue.ts). Throws only while the message was certainly not sent: the run
 * stays pending and the planner pushes it again. Otherwise it ends with a result, or with the run dropped; `send` is
 * never called again for a run it may have handed over.
 */
export const makeProcessRun = ({ connect, send, retryMs = RECORD_RETRY_MS, mediaTimeoutMs }: Deps) => async (runId: number): Promise<void> => {
    const run = await shouldSend(runId)
    if (!run) return
    const message = await resolve(run)
    if (!message) return
    const sentAs = { recipient_name: message.recipient_name, recipient_phone: message.to, body: message.text }
    const failed = (e: unknown): Outcome => ({ status: "failed", error: describe(e), ...sentAs })

    let image: Uint8Array | undefined
    try {
        if (message.media !== undefined) image = await fetchImage(message.media, mediaTimeoutMs)
        await connect(run.device_id)
    } catch (e) {
        if (!(e instanceof SendError && FINAL_BEFORE_SEND.has(e.code))) throw e
        return persist(run, failed(e), retryMs)
    }

    let outcome: Outcome
    try {
        await send(run.device_id, message.to, message.text, image)
        outcome = { status: "sent", ...sentAs }
    } catch (e) {
        if (e instanceof SendError && e.retryable) throw e
        outcome = failed(e)
    }
    await persist(run, outcome, retryMs)

    if (outcome.status !== "sent") return
    try {
        if ((await getBalance(run.user_id)) <= 0) await pauseAll(run.user_id)
    } catch (e) {
        // The message is recorded. The next run of this user finds no credits and pauses them (src/should-send.ts).
        console.error(`worker: pausing user ${run.user_id} after the last credit failed:`, e)
        reportError("worker pause after the last credit", e)
    }
}
