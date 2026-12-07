import { useEffect, useRef, useState } from "hono/jsx/dom"
import { dashApi } from "../api"
import { stores, type Boot } from "../stores"
import { tr } from "../i18n"
import { loadTestName, saveTestName } from "../test-names"
import { usesName } from "../../template"
import { CONTACT_NAME_MAX } from "../../limits"

type Template = Boot["templates"][number]

/** How long the success message shows before the dialog closes. */
const SENT_CLOSE_MS = 2000

/**
 * Sends a template from a paired device to its own number, filled with a name in the template's language. Mounted while
 * open. The caller makes sure a device is paired.
 */
export function TemplateTest({ t: tpl, onClose }: { t: Template; onClose: () => void }) {
    const t = tr()
    const words = t.dash.templates
    const dialog = useRef<HTMLDialogElement>(null)
    const devices = (stores.devices.use().data ?? []).filter((d) => d.paired)
    const [chosen, setChosen] = useState(0)
    const [name, setName] = useState(() => loadTestName(tpl.lang))
    const [result, setResult] = useState("")
    const [busy, setBusy] = useState(false)
    const [sent, setSent] = useState(false) // the success message replaces the form, then the dialog closes
    const device = devices.find((d) => d.device_id === chosen) ?? devices[0]
    const named = usesName(tpl.body)

    useEffect(() => {
        if (!dialog.current!.open) dialog.current!.showModal()
    }, [])
    useEffect(() => {
        if (!sent) return
        const timer = setTimeout(() => dialog.current?.close(), SENT_CLOSE_MS)
        return () => clearTimeout(timer)
    }, [sent])

    const send = async (e: Event) => {
        e.preventDefault()
        if (!device || busy) return
        if (named) saveTestName(tpl.lang, name)
        setBusy(true)
        const d = t.dash.devices
        setResult(d.testSending)
        const errors: Record<string, string> = { too_soon: d.testTooSoon, device_not_paired: d.testNotPaired, send_failed: d.testFailed, empty: words.testEmpty, invalid: t.common.somethingWrong, not_found: t.common.somethingWrong }
        let error = ""
        try {
            const json = { device_id: device.device_id, ...(named ? name : {}) }
            const param = { id: String(tpl.template_id) }
            const res = await dashApi.templates[":id"].test.$post({ param, json } as { param: typeof param }) // the route reads its body itself, so the types lack `json`
            if (!res.ok) error = errors[((await res.json().catch(() => ({}))) as { error?: string }).error ?? ""] ?? d.testFailed
        } catch {
            error = d.testFailed
        }
        if (!error) return setSent(true)
        setResult(error)
        setBusy(false)
    }
    const field = (key: "first_name" | "last_name", label: string) => (
        <label>
            <span>{label}</span>
            <input name={key} dir="auto" value={name[key]} maxlength={CONTACT_NAME_MAX} required={key === "first_name"} onInput={(e) => setName({ ...name, [key]: (e.target as HTMLInputElement).value })} />
        </label>
    )

    return (
        <dialog class="tpl-test" ref={dialog} onClose={onClose}>
            {sent ? (
                <p class="sent" role="status">{t.dash.devices.testSent}</p>
            ) : (
                <>
                    <h2>{words.testTitle(tpl.name)}</h2>
                    <form onSubmit={send}>
                        {devices.length > 1 && (
                            <label>
                                <span>{words.testDevice}</span>
                                <select value={String(device?.device_id)} onChange={(e: Event) => setChosen(Number((e.target as HTMLSelectElement).value))}>
                                    {devices.map((d) => <option key={d.device_id} value={String(d.device_id)}>{d.name}</option>)}
                                </select>
                            </label>
                        )}
                        {named && field("first_name", words.testFirstName)}
                        {named && field("last_name", words.testLastName)}
                        <p class="muted small" role="status">{result}</p>
                        <div class="row">
                            <button type="button" class="secondary" onClick={() => dialog.current?.close()}>{t.common.cancel}</button>
                            <button type="submit" disabled={busy || !device}>{words.testSubmit}</button>
                        </div>
                    </form>
                </>
            )}
        </dialog>
    )
}
