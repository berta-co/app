// Errors the dashboard has no words for: a server error it cannot name, or an exception of its own code. The first one
// opens a feedback dialog (components/CrashFeedback.tsx), so the user can say what they were doing.

/** A 5xx without a code of ours (`internal` is the server's "no idea"). Leaves the response unread. */
export async function isUnknownFailure(res: Response): Promise<boolean> {
    if (res.status < 500) return false
    const body = (await res.clone().json().catch(() => undefined)) as { error?: string } | undefined
    return !body?.error || body.error === "internal"
}

/** Thrown by our bundle: browser extensions and failed requests (no frame of ours) are not the app breaking. */
export const isOurThrow = (error: unknown, origin: string): boolean => error instanceof Error && !!error.stack?.includes(`${origin}/build/`)

export function createCrashes() {
    let open = false
    let dismissed = false
    const listeners = new Set<(open: boolean) => void>()
    const set = (next: boolean) => {
        open = next
        for (const listener of listeners) listener(open)
    }
    return {
        report: () => void (!open && !dismissed && set(true)),
        /** Closed by the user: it does not come back until the page is loaded again. */
        dismiss: () => {
            dismissed = true
            set(false)
        },
        /** Calls `listener` now and on every change; returns how to stop. */
        subscribe: (listener: (open: boolean) => void) => {
            listeners.add(listener)
            listener(open)
            return () => void listeners.delete(listener)
        },
    }
}

export const crashes = createCrashes()

/** Reports the app's uncaught exceptions. */
export function watchCrashes(target: Window = window) {
    const seen = (error: unknown) => void (isOurThrow(error, target.location.origin) && crashes.report())
    target.addEventListener("error", (e) => seen(e.error))
    target.addEventListener("unhandledrejection", (e) => seen(e.reason))
}
