import { useEffect, useState } from "hono/jsx/dom"
import { createNote } from "../status"

/** The state behind a <Status>: `note` is stable across renders. */
export function useStatus() {
    const [status, setStatus] = useState("")
    const [{ note, stop }] = useState(() => createNote(setStatus))
    useEffect(() => stop, [])
    return [status, note] as const
}

/** The line that reports what an action did. Always rendered (a live region), and it keeps its height so nothing jumps when the text comes and goes. */
export function Status({ text, error }: { text: string; error?: boolean }) {
    return <p class={`status small ${error ? "error" : "muted"}`} role="status">{text}</p>
}
