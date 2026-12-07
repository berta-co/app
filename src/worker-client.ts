// Client for the WA worker's private API (docs/worker.md). Requests are HMAC-signed (src/worker-auth.ts).
import { config } from "../config"
import { ENQUEUE_CHUNK, ENQUEUE_TIMEOUT_MS, GROUPS_TIMEOUT_MS, GROUP_ICON_TIMEOUT_MS, PAIR_CODE_REQUEST_TIMEOUT_MS, TEST_SEND_TIMEOUT_MS } from "./limits"
import { signRequest } from "./worker-auth"
import type { QueuedRun } from "./runs"
import type { WaGroup } from "../worker/groups"

/** The worker's private API. In production the web app reaches it by component name (WORKER_URL in app.yml). */
export const WORKER_URL = process.env.WORKER_URL ?? `http://localhost:${config.wa.apiPort}`

const toWire = ({ run_id, device_id, at }: QueuedRun) => ({ run_id, device_id, at: at.toISOString() })

/**
 * Hands runs to the worker's queue, ENQUEUE_CHUNK per request (the worker caps a request's size). Safe to repeat: a run
 * replaces the waiting one of the same id, and one being sent is ignored (counted in `duplicates`). Throws if the worker is
 * unreachable or rejects a request.
 */
export async function enqueue(runs: QueuedRun[], opts: { baseUrl?: string; timeoutMs?: number } = {}): Promise<{ accepted: number; duplicates: number }> {
    const total = { accepted: 0, duplicates: 0 }
    for (let i = 0; i < runs.length; i += ENQUEUE_CHUNK) {
        const body = JSON.stringify({ messages: runs.slice(i, i + ENQUEUE_CHUNK).map(toWire) })
        const res = await fetch(`${opts.baseUrl ?? WORKER_URL}/v1/enqueue`, {
            method: "POST",
            headers: { "content-type": "application/json", ...signRequest("POST", "/v1/enqueue", body) },
            body,
            signal: AbortSignal.timeout(opts.timeoutMs ?? ENQUEUE_TIMEOUT_MS),
        })
        const out = (await res.json().catch(() => null)) as { accepted?: number; duplicates?: number } | null
        if (!res.ok || typeof out?.accepted !== "number") throw new Error(`worker enqueue failed: HTTP ${res.status}`)
        total.accepted += out.accepted
        total.duplicates += out.duplicates ?? 0
    }
    return total
}

let testWorkerUrl: string | undefined
/** Points the test sends, group queries and code pairings at another worker (tests); no argument restores `WORKER_URL`. */
export const setWorkerUrl = (url?: string) => void (testWorkerUrl = url)

/** A request the worker answers at once from a device's connection failed; `code` is the worker's error. */
export class WorkerError extends Error {
    constructor(
        readonly code: string,
        readonly status: number,
    ) {
        super(`worker request failed: ${code}`)
    }
}

type Options = { baseUrl?: string; timeoutMs?: number }

async function ask(path: string, input: unknown, timeoutMs: number, opts: Options): Promise<Response> {
    const body = JSON.stringify(input)
    const res = await fetch(`${opts.baseUrl ?? testWorkerUrl ?? WORKER_URL}${path}`, {
        method: "POST",
        headers: { "content-type": "application/json", ...signRequest("POST", path, body) },
        body,
        signal: AbortSignal.timeout(opts.timeoutMs ?? timeoutMs),
    })
    if (res.ok) return res
    const out = (await res.json().catch(() => null)) as { error?: string } | null
    throw new WorkerError(out?.error ?? "worker_error", res.status)
}

/** Asks the worker to send `message` (with `media`, the Space object it captions) right now from a device: a test message. Not queued, not recorded, no credit. Throws `WorkerError`. */
export async function sendTest(input: { device_id: number; to: string; message: string; media?: string }, opts: Options = {}): Promise<void> {
    await ask("/v1/test", input, TEST_SEND_TIMEOUT_MS, opts)
}

/** The groups the device's number is in, asked of WhatsApp. Throws `WorkerError`. */
export async function fetchWaGroups(device_id: number, opts: Options = {}): Promise<WaGroup[]> {
    const out = (await (await ask("/v1/groups", { device_id }, GROUPS_TIMEOUT_MS, opts)).json()) as { groups: WaGroup[] }
    return out.groups
}

/** A temporary URL of a group's picture, or null when it has none. Throws `WorkerError`. */
export async function fetchGroupIconUrl(device_id: number, wa_id: string, opts: Options = {}): Promise<string | null> {
    return ((await (await ask("/v1/groups/icon", { device_id, wa_id }, GROUP_ICON_TIMEOUT_MS, opts)).json()) as { url: string | null }).url
}

/** Asks the worker to start pairing a device by link code; the worker keeps the attempt open. Throws `WorkerError`. */
export async function requestPairingCode(input: { user_id: number; device_id: number; phone: string }, opts: Options = {}): Promise<{ code: string; expires_in: number }> {
    return (await (await ask("/v1/pair", input, PAIR_CODE_REQUEST_TIMEOUT_MS, opts)).json()) as { code: string; expires_in: number }
}

export type PairingStatus = { status: "waiting" | "none" } | { status: "failed"; code: string }

/** What the last link-code attempt of a device came to, as the worker remembers it. Throws `WorkerError`. */
export async function fetchPairingStatus(device_id: number, opts: Options = {}): Promise<PairingStatus> {
    return (await (await ask("/v1/pair/status", { device_id }, ENQUEUE_TIMEOUT_MS, opts)).json()) as PairingStatus
}
