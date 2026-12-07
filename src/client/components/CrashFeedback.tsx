import { useEffect, useState } from "hono/jsx/dom"
import { FEEDBACK_MAX, FEEDBACK_PER_USER } from "../../limits"
import { ApiError, api, unwrap } from "../api"
import { crashes } from "../crash"
import { tr } from "../i18n"
import { useReadOnly } from "../read-only"
import { Status, useStatus } from "./Status"

/** At the bottom of the screen after an unknown error: what the user was doing, sent as bug feedback. */
export function CrashFeedback() {
    const t = tr()
    const words = t.dash.crash
    const [open, setOpen] = useState(false)
    const [text, setText] = useState("")
    const [sending, setSending] = useState(false)
    const [sent, setSent] = useState(false)
    const [status, note] = useStatus()
    const readOnly = useReadOnly()
    useEffect(() => crashes.subscribe(setOpen), [])
    if (!open || readOnly) return null

    const send = async (e: Event) => {
        e.preventDefault()
        if (!text.trim()) return note(t.feedback.invalid)
        setSending(true)
        note("")
        try {
            await unwrap(await api.feedback.$post({ json: { body: text, type: "bug" } }))
            setSent(true)
        } catch (err) {
            note(err instanceof ApiError && err.code === "limit" ? t.feedback.limit(FEEDBACK_PER_USER) : words.failed)
        }
        setSending(false)
    }
    // Not modal: the dashboard stays usable around it.
    return (
        <div class="crash" role="dialog" aria-labelledby="crash-title">
            <h2 id="crash-title">{words.title}</h2>
            {sent ? (
                <>
                    <p role="status">{words.sent}</p>
                    <div class="actions">
                        <button type="button" class="secondary" onClick={crashes.dismiss}>{t.common.close}</button>
                    </div>
                </>
            ) : (
                <form onSubmit={send}>
                    <p class="small">{words.text}</p>
                    <textarea dir="auto" rows={3} maxlength={FEEDBACK_MAX} required aria-label={words.placeholder} placeholder={words.placeholder} value={text} onInput={(e: Event) => setText((e.target as HTMLTextAreaElement).value)}></textarea>
                    <Status text={status} error />
                    <div class="actions">
                        <button type="button" class="secondary" onClick={crashes.dismiss}>{t.common.close}</button>
                        <button type="submit" disabled={sending}>{t.feedback.send}</button>
                    </div>
                </form>
            )}
        </div>
    )
}
