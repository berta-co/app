// On phones the contacts, templates and scheduling tabs work as on a computer; the other tabs are read-only (the notice in
// App.tsx says so) and hide their controls that change something.
// A convenience for small screens, not a permission: the server treats a phone like any other browser.
import { useEffect, useState } from "hono/jsx/dom"

/** Narrow screens, and phones held sideways. The width is the one at which style.css switches to the phone layout. */
export const READ_ONLY_QUERY = "(max-width: 720px), (pointer: coarse) and (max-height: 500px)"

export function useReadOnly(): boolean {
    const [on, set] = useState(() => matchMedia(READ_ONLY_QUERY).matches)
    useEffect(() => {
        const media = matchMedia(READ_ONLY_QUERY)
        const change = () => set(media.matches)
        media.addEventListener("change", change)
        change()
        return () => media.removeEventListener("change", change)
    }, [])
    return on
}
