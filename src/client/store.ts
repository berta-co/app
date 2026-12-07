// A tiny observable store for one dashboard data type. It owns a loader and refetches it when told the data changed (`invalidate`),
// but only while something shows it and the page is visible; otherwise it just remembers it is stale and refetches when shown.
// `set` is the future in-place update path (a new contact added without refetching the list).
import { useSyncExternalStore } from "hono/jsx/dom"

export type Snapshot<T> = { data: T | undefined; status: "idle" | "loading" | "ready" | "error"; stale: boolean }

export type Store<T> = {
    get(): Snapshot<T>
    subscribe(fn: () => void): () => void
    /** Loads now, whatever the state. Concurrent calls share one request. Never rejects: a failure keeps the data and sets status "error". */
    refetch(): Promise<void>
    /** Loads if the store is stale, shown (subscribed) and the page is visible. */
    refetchIfStale(): Promise<void>
    /**
     * The data changed on the server: refetch (once per burst) if shown and visible, otherwise only remember it is stale.
     * Resolves when a load that includes the change has finished, or at once if none is due. Never rejects.
     */
    invalidate(): Promise<void>
    set(data: T): void
    /** Hook: the current snapshot, re-rendering the component on every change. Subscribing counts as "shown". */
    use(): Snapshot<T>
}

const pageVisible = () => typeof document === "undefined" || document.visibilityState === "visible"

export function createStore<T>(load: () => Promise<T>, opts: { seed?: T; isVisible?: () => boolean } = {}): Store<T> {
    const isVisible = opts.isVisible ?? pageVisible
    let snap: Snapshot<T> = "seed" in opts ? { data: opts.seed, status: "ready", stale: false } : { data: undefined, status: "idle", stale: true }
    const listeners = new Set<() => void>()
    let inflight: Promise<void> | null = null
    let dirty = false // invalidated while a load was in flight: that load may predate the change
    let scheduled: Promise<void> | null = null // the load a burst of invalidations is waiting for

    const emit = (next: Partial<Snapshot<T>>) => {
        snap = { ...snap, ...next }
        for (const l of [...listeners]) l()
    }
    const shown = () => listeners.size > 0 && isVisible()

    const run = (): Promise<void> => {
        if (inflight) return inflight
        emit({ status: "loading" })
        inflight = (async () => {
            let loading: Promise<T>
            try {
                loading = load()
            } catch (e) {
                loading = Promise.reject(e)
            }
            try {
                const data = await loading
                emit({ data, status: "ready", stale: dirty })
            } catch {
                emit({ status: "error", stale: true })
            } finally {
                inflight = null
            }
            if (dirty) {
                dirty = false
                if (shown()) await run()
            }
        })()
        return inflight
    }

    const refetchIfStale = (): Promise<void> => (snap.stale && shown() ? run() : Promise.resolve())

    const store: Store<T> = {
        get: () => snap,
        subscribe(fn) {
            listeners.add(fn)
            if (snap.stale) void refetchIfStale()
            return () => void listeners.delete(fn)
        },
        refetch: run,
        refetchIfStale,
        invalidate() {
            if (inflight) dirty = true
            if (!snap.stale) emit({ stale: true })
            if (!shown()) return Promise.resolve()
            // A load in flight resolves only after the follow-up it now owes.
            if (inflight) return inflight
            return (scheduled ??= Promise.resolve().then(() => {
                scheduled = null
                if (inflight) return inflight
                return shown() ? run() : undefined
            }))
        },
        set: (data) => emit({ data, status: "ready", stale: false }),
        use: () => useSyncExternalStore(store.subscribe, store.get),
    }
    return store
}
