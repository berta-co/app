import type { Env } from "./stores"

/** Loads and starts the recorder when the page was told to; the dashboard works the same if it cannot (blockers). */
export async function startRecording(recording: Env["recording"]): Promise<void> {
    if (!recording) return
    try {
        const recorder = (await import(recording.script)) as typeof import("./record")
        recorder.record(recording.token, recording.host)
    } catch (err) {
        console.warn("session recording did not start", err)
    }
}
