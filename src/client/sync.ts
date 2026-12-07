// Keeps the dashboard in step with its own writes: every non-GET request carries this tab's id (its pushes are tagged with it,
// and live.ts ignores them here), and resolves once the stores the answer names (`X-Changed`) have reloaded. So no component
// reloads anything after saving.
import { CHANGED_HEADER, STORE_NAMES, TAB_HEADER, type StoreName } from "../store-names"
import { crashes, isUnknownFailure } from "./crash"
import { invalidateAll } from "./live"

export type SyncStores = Record<StoreName, { invalidate(): Promise<void> }>

/** Random per page load. Not `randomUUID`: it is missing on plain-http development hosts. */
export const TAB_ID = Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => b.toString(16).padStart(2, "0")).join("")

const known = new Set<string>(STORE_NAMES)
let bound: SyncStores | undefined

/** The stores the app's writes reload; call once, before rendering. */
export const bindSync = (stores: SyncStores): void => void (bound = stores)

/** A `fetch` for the RPC clients (src/client/api.ts). */
export function createSyncFetch(opts: { stores?: () => SyncStores | undefined; tabId?: string; fetch?: typeof fetch; onUnknown?: () => void } = {}): typeof fetch {
    const { stores = () => bound, tabId = TAB_ID, onUnknown = crashes.report } = opts
    /** Looks at the answer on the side: the caller does not wait for it. */
    const watch = (res: Response) => {
        void isUnknownFailure(res).then((unknown) => unknown && onUnknown())
        return res
    }
    return (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
        const send = opts.fetch ?? fetch // looked up per call: tests replace the global
        const method = (init?.method ?? "GET").toUpperCase()
        if (method === "GET" || method === "HEAD") return watch(await send(input, init))
        const headers = new Headers(init?.headers)
        headers.set(TAB_HEADER, tabId)
        const all = () => {
            const s = stores()
            if (s) invalidateAll(s)
        }
        let res: Response
        try {
            res = watch(await send(input, { ...init, headers }))
        } catch (e) {
            all() // the write may have gone through
            throw e
        }
        if (res.status >= 500) all()
        else {
            const s = stores()
            const names = (res.headers.get(CHANGED_HEADER)?.split(",") ?? []).filter((n): n is StoreName => known.has(n))
            if (s) await Promise.all(names.map((n) => s[n].invalidate()))
        }
        return res
    }) as typeof fetch
}
