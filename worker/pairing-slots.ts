// Who may start a QR pairing now. In memory, like the sessions (the worker is a single instance), so a restart resets it.
import { MAX_PAIRINGS, PAIR_ATTEMPTS_PER_HOUR } from "../src/limits"

const HOUR = 3600_000
/** `busy`: this user is pairing already; `full`: all places are taken; `rate`: this user's hourly attempts are used up. */
export type PairingStart = "ok" | "busy" | "full" | "rate"

export class PairingSlots {
    private readonly active = new Set<number>()
    private readonly attempts = new Map<number, number[]>()

    /**
     * Why `start` would not give the user a place now, or null. Changes nothing. `replacing`: the user's own active
     * place is about to be freed, so it neither makes them busy nor counts towards the total.
     */
    refusal(user_id: number, now = Date.now(), replacing = false): Exclude<PairingStart, "ok"> | null {
        const own = this.active.has(user_id)
        if (own && !replacing) return "busy"
        if (this.recent(user_id, now).length >= PAIR_ATTEMPTS_PER_HOUR) return "rate"
        if (this.active.size - (own ? 1 : 0) >= MAX_PAIRINGS) return "full"
        return null
    }

    /** Takes a place for the user when it answers "ok" (only those count as attempts); release it with `end`. */
    start(user_id: number, now = Date.now()): PairingStart {
        const refused = this.refusal(user_id, now)
        if (refused) return refused
        this.active.add(user_id)
        this.attempts.set(user_id, [...this.recent(user_id, now), now])
        return "ok"
    }

    end(user_id: number): void {
        this.active.delete(user_id)
    }

    private recent(user_id: number, now: number): number[] {
        return (this.attempts.get(user_id) ?? []).filter((t) => now - t < HOUR)
    }
}
