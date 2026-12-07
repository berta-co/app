import { useEffect, useRef } from "hono/jsx/dom"
import { tr } from "../i18n"

type Request = { text?: string; label: string; resolve: (ok: boolean) => void }
let open: ((r: Request) => void) | null = null

/** Asks the user to confirm (the dialog is `<ConfirmDialog />`, mounted once by the app). Resolves true on confirm, false on cancel/close. */
export const ask = (text?: string, label = tr().common.delete): Promise<boolean> =>
    new Promise((resolve) => {
        if (!open) return resolve(false)
        open({ text, label, resolve })
    })

export function ConfirmDialog() {
    const t = tr()
    const dialog = useRef<HTMLDialogElement>(null)
    const text = useRef<HTMLParagraphElement>(null)
    const ok = useRef<HTMLButtonElement>(null)
    const pending = useRef<((ok: boolean) => void) | null>(null)

    const answer = (value: boolean) => {
        const done = pending.current
        pending.current = null
        if (dialog.current?.open) dialog.current.close()
        done?.(value)
    }
    useEffect(() => {
        open = (r) => {
            pending.current?.(false)
            pending.current = r.resolve
            text.current!.textContent = r.text ?? ""
            text.current!.hidden = !r.text
            ok.current!.textContent = r.label
            dialog.current!.showModal()
        }
        return () => void (open = null)
    }, [])

    return (
        <dialog id="confirm" ref={dialog} onClose={() => answer(false)}>
            <h2>{t.dash.confirm.title}</h2>
            <p id="confirm-text" class="muted" ref={text}></p>
            <div class="row">
                <button type="button" id="confirm-cancel" class="secondary" onClick={() => answer(false)}>{t.common.cancel}</button>
                <button type="button" id="confirm-ok" class="danger" ref={ok} onClick={() => answer(true)}>{t.common.delete}</button>
            </div>
        </dialog>
    )
}
