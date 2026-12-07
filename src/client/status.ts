/** Shows a status text. `done` marks the outcome of a finished action, which goes away by itself; progress and errors stay until replaced. */
export type Note = (text: string, done?: boolean) => void

export const STATUS_MS = 4000

export function createNote(show: (text: string) => void, ms = STATUS_MS): { note: Note; stop: () => void } {
    let timer: ReturnType<typeof setTimeout> | undefined
    const stop = () => clearTimeout(timer)
    const note: Note = (text, done) => {
        stop()
        show(text)
        if (done) timer = setTimeout(() => show(""), ms)
    }
    return { note, stop }
}
