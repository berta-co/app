// Which stores a dashboard write changed: the names `notifyUser` is called with while the request runs, answered as `X-Changed`
// (so the tab reloads exactly those, without push), and the writing tab's id, which that write's pushes carry so the tab ignores them.
import { AsyncLocalStorage } from "node:async_hooks"
import type { MiddlewareHandler } from "hono"
import { CHANGED_HEADER, TAB_HEADER, TAB_ID_PATTERN, type StoreName } from "./store-names"

type Write = { userId: number; tab: string | undefined; stores: Set<StoreName>; open: boolean }

const current = new AsyncLocalStorage<Write>()

/**
 * Records `stores` for the current request when `userId` is its user and the response is not built yet. Returns the tab id the
 * push should carry: only for what the response lists, so a tab never ignores a change it was not told about.
 */
export function noteChanged(userId: number, stores: StoreName[]): string | undefined {
    const write = current.getStore()
    if (!write?.open || write.userId !== userId) return undefined
    for (const s of stores) write.stores.add(s)
    return write.tab
}

/** For dashboard routes, after the user is known. */
export const reportChanges: MiddlewareHandler<{ Variables: { user_id: number } }> = async (c, next) => {
    if (c.req.method === "GET" || c.req.method === "HEAD") return next()
    const tab = c.req.header(TAB_HEADER)
    const write: Write = { userId: c.get("user_id"), tab: tab !== undefined && TAB_ID_PATTERN.test(tab) ? tab : undefined, stores: new Set(), open: true }
    try {
        await current.run(write, next)
    } finally {
        write.open = false
    }
    if (write.stores.size) c.res.headers.set(CHANGED_HEADER, [...write.stores].join(","))
}
