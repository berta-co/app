// The dead man's switch (docs/monitoring.md): the send job pings HEARTBEAT_URL after each good run, and the service
// behind it alerts the owner when the pings stop, which covers everything a job that no longer runs cannot report itself.
import { HEARTBEAT_TIMEOUT_MS } from "./limits"

let injected: typeof fetch | null = null

/** Test hook: inject a fetch (null restores the default, which sends nothing under NODE_ENV=test). */
export const setHeartbeat = (f: typeof fetch | null) => void (injected = f)

/** Never throws. Without the URL nothing is sent. */
export async function beat(): Promise<void> {
    const url = process.env.HEARTBEAT_URL
    const doFetch = injected ?? (process.env.NODE_ENV === "test" ? null : fetch)
    if (!url || !doFetch) return
    try {
        const res = await doFetch(url, { signal: AbortSignal.timeout(HEARTBEAT_TIMEOUT_MS) })
        if (!res.ok) console.error(`heartbeat: HTTP ${res.status}`)
    } catch (e) {
        console.error("heartbeat failed:", e instanceof Error ? e.message : e)
    }
}
