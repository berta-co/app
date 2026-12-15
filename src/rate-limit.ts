// A fixed-window counter per key, in memory (the web service is one instance; a restart forgets, which only loosens it).
const windows = new Map<string, { start: number; count: number }>()
const MAX_KEYS = 10_000

/** True when `key` has used up `max` in the current `windowMs`; otherwise counts this call. */
export function rateLimited(key: string, max: number, windowMs: number, now = Date.now()): boolean {
    const w = windows.get(key)
    if (!w || now - w.start >= windowMs) {
        if (windows.size >= MAX_KEYS) for (const [k, v] of windows) if (now - v.start >= windowMs) windows.delete(k)
        windows.set(key, { start: now, count: 1 })
        return false
    }
    if (w.count >= max) return true
    w.count++
    return false
}

/** Tests: forget every counter. */
export const resetRateLimits = () => windows.clear()
