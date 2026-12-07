// Turns "these stores changed" events (FCM relayed by the service worker) into store invalidation, once per burst.
import { LIVE_POLL_MS } from "../limits"
import { STORE_NAMES, type StoreName } from "../store-names"

type Invalidatable = { invalidate(): unknown }
type Timers = { debounceMs?: number; setTimer?: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>; clearTimer?: (t: ReturnType<typeof setTimeout>) => void }

const known = new Set<string>(STORE_NAMES)

export function createLive(stores: Record<StoreName, Invalidatable>, opts: Timers = {}) {
    const { debounceMs = 300, setTimer = setTimeout, clearTimer = clearTimeout } = opts
    const pending = new Set<StoreName>()
    let timer: ReturnType<typeof setTimeout> | undefined
    const flush = () => {
        timer = undefined
        const names = [...pending]
        pending.clear()
        for (const n of names) stores[n].invalidate()
    }
    return {
        /** Collects store names (unknown ones are ignored) and invalidates each once, `debounceMs` after the last event. */
        receive(names: readonly string[]): void {
            let any = false
            for (const n of names) if (known.has(n)) (pending.add(n as StoreName), (any = true))
            if (!any) return
            if (timer !== undefined) clearTimer(timer)
            timer = setTimer(flush, debounceMs) as ReturnType<typeof setTimeout> // a number in the DOM types
        },
    }
}

/** Every store reloads (the shown ones now, the others when shown). */
export function invalidateAll(stores: Record<StoreName, Invalidatable>): void {
    for (const n of STORE_NAMES) void stores[n].invalidate()
}

/**
 * Relays `{ type: "berta-live", stores, tab }` messages from the service worker, except those caused by this tab (`tab` is
 * `own`): its write's answer already reloaded them. Returns a function that stops listening.
 */
export function attachServiceWorker(live: { receive(names: readonly string[]): void }, target: EventTarget = navigator.serviceWorker, own?: string): () => void {
    const onMessage = (e: Event) => {
        const data = (e as MessageEvent).data as { type?: string; stores?: unknown; tab?: unknown } | null
        if (data?.type !== "berta-live" || !Array.isArray(data.stores) || (own && data.tab === own)) return
        live.receive(data.stores.filter((s): s is string => typeof s === "string"))
    }
    target.addEventListener("message", onMessage)
    return () => target.removeEventListener("message", onMessage)
}

/**
 * Coming back to the page, or back online, reloads: what changed meanwhile may have had no push, and a write whose answer was
 * lost offline could not reload then. Returns a function that stops listening.
 */
export function attachVisibility(stores: Record<StoreName, Invalidatable>, doc: Document = document, win: EventTarget = window): () => void {
    const onChange = () => {
        if (doc.visibilityState === "visible") invalidateAll(stores)
    }
    const onOnline = () => invalidateAll(stores)
    doc.addEventListener("visibilitychange", onChange)
    win.addEventListener("online", onOnline)
    return () => {
        doc.removeEventListener("visibilitychange", onChange)
        win.removeEventListener("online", onOnline)
    }
}

/** Where the browser's push token is kept while live updates are on (components/LiveControls.tsx). */
export const LIVE_TOKEN_KEY = "live-token"

const browser = {
    token: () => ("serviceWorker" in navigator ? localStorage.getItem(LIVE_TOKEN_KEY) : null),
    permission: () => (typeof Notification === "undefined" ? "denied" : Notification.permission),
}

type Registration = { token(): Promise<string>; register(token: string): Promise<boolean>; keep(token: string): void }

/**
 * Registers this browser's push token for the signed-in user and keeps it. Run on every load, changed or not: the server may
 * hold it for another account that signed in here, or no longer at all.
 */
export async function registerToken({ token, register, keep }: Registration): Promise<void> {
    const t = await token()
    if (!(await register(t))) throw new Error("register")
    keep(t)
}

/** Whether this browser gets pushes. False when that cannot be told (e.g. storage is blocked). */
export function receivingLive(read: { token(): string | null; permission(): string } = browser): boolean {
    try {
        return read.token() !== null && read.permission() === "granted"
    } catch {
        return false
    }
}

type Poll = { receiving(): boolean; doc?: Document; setEvery?: (fn: () => void, ms: number) => unknown; clearEvery?: (t: unknown) => void }

/** Without pushes, the visible page reloads every LIVE_POLL_MS: sends, opt-outs and logouts happen without it. Returns a stop. */
export function attachPoll(stores: Record<StoreName, Invalidatable>, opts: Poll): () => void {
    const { receiving, doc = document, setEvery = (fn, ms) => setInterval(fn, ms), clearEvery = (t) => clearInterval(t as ReturnType<typeof setInterval>) } = opts
    const timer = setEvery(() => {
        if (doc.visibilityState === "visible" && !receiving()) invalidateAll(stores)
    }, LIVE_POLL_MS)
    return () => clearEvery(timer)
}
