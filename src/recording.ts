// Session recording of the dashboard (PostHog Replay, docs/session-recording.md): whether this page may load the recorder
// (src/client/record.ts). Never for visitors from Europe or an unknown country, a browser with Global Privacy Control or a
// bot, and only in production (or switched on by a test).
import type { Context } from "hono"
import { config } from "../config"
import { asset } from "./assets"
import { mayMeasure } from "./visitor"

let forced = false

/** Test hook: record outside production too (false restores the default). */
export const setRecording = (on: boolean): void => void (forced = on)

/** What the dashboard needs to record, or null: it then loads nothing. */
export function recordingFor(c: Context): { token: string; host: string; script: string } | null {
    const { token, host } = config.posthog
    if (!(forced || process.env.NODE_ENV === "production") || !token || !mayMeasure(c)) return null
    return { token, host, script: asset("/build/record.js") }
}
