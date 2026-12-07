// The WhatsApp Web version the sockets announce. WhatsApp refuses an old one (405, "Connection Failure"), and the one
// bundled with Baileys goes stale between releases, so it is asked for (web.whatsapp.com/sw.js).
import { fetchLatestWaWebVersion, type WAVersion } from "@whiskeysockets/baileys"
import { reportError } from "../src/discord"
import { WA_VERSION_TIMEOUT_MS } from "../src/limits"

const defaults = {
    fetchVersion: () => fetchLatestWaWebVersion({ signal: AbortSignal.timeout(WA_VERSION_TIMEOUT_MS) }),
    onError: (e: unknown) => {
        console.error("worker: fetching the WhatsApp Web version failed:", e)
        reportError("worker WhatsApp Web version", e)
    },
}

export function createWaVersion(overrides: Partial<typeof defaults> = {}) {
    const deps = { ...defaults, ...overrides }
    let version: WAVersion | undefined
    return {
        /** Never rejects. A failure keeps what was fetched before. */
        async refresh(): Promise<void> {
            // It does not throw: a failure answers with the bundled version and `isLatest: false`.
            const fetched = await deps.fetchVersion()
            if (fetched.isLatest) version = fetched.version
            else deps.onError(new Error((fetched as { error?: { message?: string } }).error?.message ?? "no version"))
        },
        /** To spread into a socket's config: empty (Baileys' bundled version) until a fetch worked. */
        options: (): { version?: WAVersion } => (version ? { version } : {}),
    }
}

export const waVersion = createWaVersion()
