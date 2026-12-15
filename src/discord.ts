// Discord alerts for the owner (new feedback, signups, answered surveys and onboarding questions, app errors) through an incoming webhook (DISCORD_WEBHOOK_URL in .env).
// Fire-and-forget: nothing here throws, blocks or fails a request. Without the URL, or under `bun test` (NODE_ENV=test) unless a
// fetch was injected with setDiscord, nothing is sent.
import { DISCORD_DEDUPE_MS, DISCORD_ERRORS_PER_HOUR, DISCORD_MAX_CHARS } from "./limits"

export type DiscordKind = "signup" | "feedback" | "survey" | "onboarding" | "error"

const PREFIX: Record<DiscordKind, string> = { signup: "🆕", feedback: "💬", survey: "📝", onboarding: "🧭", error: "🚨" }
const HOUR_MS = 60 * 60_000

let injected: typeof fetch | null = null
const seen = new Map<string, number>() // dedupe key -> last sent (ms)
let errorTimes: number[] = []

/** Posts on their way, for `flushDiscord`. */
const pending = new Set<Promise<unknown>>()

/** Resolves when every alert sent so far has gone out (or failed): a job must wait before it exits. */
export const flushDiscord = async (): Promise<void> => void (await Promise.allSettled([...pending]))

/** Test hook: inject a fetch (null restores the default, which sends nothing under NODE_ENV=test). */
export function setDiscord(f: typeof fetch | null): void {
    injected = f
}

/** Test hook: forget the dedupe and rate-cap state. */
export function resetDiscord(): void {
    seen.clear()
    errorTimes = []
}

/** Posts one message. A `dedupeKey` already sent in the last 10 minutes is dropped; errors are capped at 10 per hour. */
export function notifyDiscord(kind: DiscordKind, text: string, dedupeKey?: string): void {
    try {
        const url = process.env.DISCORD_WEBHOOK_URL
        const doFetch = injected ?? (process.env.NODE_ENV === "test" ? null : fetch)
        if (!url || !doFetch) return
        const now = Date.now()
        if (dedupeKey !== undefined) {
            const last = seen.get(dedupeKey)
            if (last !== undefined && now - last < DISCORD_DEDUPE_MS) return
            seen.set(dedupeKey, now)
            if (seen.size > 500) for (const [k, t] of seen) if (now - t >= DISCORD_DEDUPE_MS) seen.delete(k)
        }
        if (kind === "error") {
            errorTimes = errorTimes.filter((t) => now - t < HOUR_MS)
            if (errorTimes.length >= DISCORD_ERRORS_PER_HOUR) return
            errorTimes.push(now)
        }
        const content = `${PREFIX[kind]} ${text}`.slice(0, DISCORD_MAX_CHARS)
        const post: Promise<unknown> = doFetch(url, {
            method: "POST",
            headers: { "content-type": "application/json" },
            // Feedback text is user-written: never let it ping anyone (@everyone, <@id>).
            body: JSON.stringify({ content, allowed_mentions: { parse: [] } }),
            signal: AbortSignal.timeout(5000),
        })
            .catch(() => {})
            .finally(() => pending.delete(post))
        pending.add(post)
    } catch {
        // alerts must never break the caller
    }
}

/** Alerts an app error (deduped per context + message). */
export function reportError(context: string, err: unknown): void {
    const message = err instanceof Error ? err.message : String(err)
    const detail = err instanceof Error && err.stack ? err.stack : message
    notifyDiscord("error", `${context}: ${detail}`, `error:${context}:${message}`)
}
