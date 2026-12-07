import { useEffect, useState } from "hono/jsx/dom"
import { ApiError, dashApi, unwrap } from "../api"
import { deviceScheduleCount, pairTarget } from "../derived"
import { stores, type Boot } from "../stores"
import { useReadOnly } from "../read-only"
import { tr } from "../i18n"
import { Icon } from "./Icon"
import { Monitor } from "lucide"
import { ask } from "./Confirm"
import { Pairing } from "./Pairing"
import { TrashButton } from "./TrashButton"
import { Status, useStatus } from "./Status"
import type { Note } from "../status"
import { DEVICE_NAME_MAX } from "../../limits"

type Device = Boot["devices"][number]

const explain = (e: unknown) => {
    const t = tr()
    const errors: Record<string, string> = { limit: t.dash.devices.limit, invalid: t.dash.devices.invalid }
    return e instanceof ApiError ? (errors[e.code] ?? t.common.somethingWrong) : t.common.somethingWrong
}

function TestButton({ d }: { d: Device }) {
    const t = tr().dash.devices
    const TEST_ERRORS: Record<string, string> = { too_soon: t.testTooSoon, device_not_paired: t.testNotPaired, send_failed: t.testFailed }
    const [label, setLabel] = useState<string | null>(null) // non-null while a result is shown
    const [busy, setBusy] = useState(false)
    const send = async () => {
        setBusy(true)
        setLabel(t.testSending)
        let text = t.testSent
        try {
            const res = await dashApi.devices[":id"].test.$post({ param: { id: String(d.device_id) } })
            if (!res.ok) text = TEST_ERRORS[((await res.json().catch(() => ({}))) as { error?: string }).error ?? ""] ?? TEST_ERRORS.send_failed!
        } catch {
            text = TEST_ERRORS.send_failed!
        }
        setLabel(text)
        setTimeout(() => (setLabel(null), setBusy(false)), 4000)
    }
    return <button type="button" disabled={busy} onClick={send}>{label ?? t.testButton}</button>
}

function Row({ d, schedules, pair, note }: { d: Device; schedules: number; pair: (d: Device) => void; note: Note }) {
    const t = tr()
    const [name, setName] = useState<string | null>(null) // set while the user edits the name
    const id = { param: { id: String(d.device_id) } }
    const readOnly = useReadOnly()
    const save = async (input: HTMLInputElement) => {
        const next = input.value.trim()
        setName(null)
        if (!next || next === d.name) return
        try {
            await unwrap(await dashApi.devices[":id"].$put({ ...id, json: { name: next } } as typeof id)) // the route reads its body itself, so the types lack `json`
        } catch (e) {
            note(explain(e))
        }
    }
    const remove = async () => {
        if (!(await ask(t.dash.devices.deleteConfirm(d.name, schedules)))) return
        try {
            await unwrap(await dashApi.devices[":id"].$delete(id))
        } catch (e) {
            note(explain(e))
        }
    }
    return (
        <li class="device">
            <span class="phone">
                <span class={d.paired ? "status-dot on" : "status-dot"} role="img" title={d.paired ? t.dash.devices.paired : t.dash.devices.unpaired} aria-label={d.paired ? t.dash.devices.paired : t.dash.devices.unpaired}></span>
                {d.phone_number ? `+${d.phone_number}` : t.dash.devices.notPairedYet}
            </span>
            {readOnly ? <strong>{d.name}</strong> : <form class="rename" onSubmit={(e) => (e.preventDefault(), void save((e.currentTarget as HTMLFormElement).elements.namedItem("name") as HTMLInputElement))}>
                <input
                    name="name"
                    value={name ?? d.name}
                    maxlength={DEVICE_NAME_MAX}
                    required
                    aria-label={t.dash.devices.name}
                    title={t.dash.devices.clickToRename}
                    onInput={(e) => setName((e.target as HTMLInputElement).value)}
                    onBlur={(e) => name !== null && void save(e.target as HTMLInputElement)}
                    onKeyDown={(e) => {
                        if (e.key === "Escape") (setName(null), (e.target as HTMLInputElement).blur())
                    }}
                />
            </form>}
            {!readOnly && (
                <div class="actions">
                    {d.paired && <TestButton d={d} />}
                    {!d.paired && <button type="button" class="pair-attention" onClick={() => pair(d)}>{d.phone_number ? t.dash.devices.pairAgain : t.dash.devices.pair}</button>}
                    <TrashButton onClick={remove} />
                </div>
            )}
        </li>
    )
}

export function Devices() {
    const t = tr()
    const devices = stores.devices.use().data ?? []
    const schedules = stores.schedules.use().data ?? []
    const [status, note] = useStatus()
    const [pairing, setPairing] = useState<Device | null>(() => pairTarget(location.search, devices))
    const readOnly = useReadOnly()
    // The link has done its job: a reload must not start pairing again.
    useEffect(() => {
        const url = new URL(location.href)
        if (!url.searchParams.has("pair")) return
        url.searchParams.delete("pair")
        history.replaceState(history.state, "", url)
    }, [])
    // Once the open device shows as paired (the worker flipped it), the dialog has nothing left to say.
    useEffect(() => {
        if (pairing && devices.find((d) => d.device_id === pairing.device_id)?.paired) setPairing(null)
    }, [devices])

    const add = async (e: Event) => {
        e.preventDefault()
        const form = e.currentTarget as HTMLFormElement
        try {
            await unwrap(await dashApi.devices.$post({ json: { name: (form.elements.namedItem("name") as HTMLInputElement).value } }))
            form.reset()
            note("")
        } catch (err) {
            note(explain(err))
        }
    }
    return (
        <>
            <div class="group">
                <h2>{t.dash.devices.listTitle}</h2>
                {readOnly && !devices.some((d) => d.paired) && (
                    <p class="readonly-notice use-computer" role="note">
                        <Icon icon={Monitor} />
                        <span>
                            {t.dash.devices.useComputer.title} <span class="detail">{t.dash.devices.useComputer.body}</span>
                        </span>
                    </p>
                )}
                {!readOnly && (
                    <>
                        <form class="inline add" onSubmit={add}>
                            <input name="name" placeholder={t.dash.devices.namePlaceholder} maxlength={DEVICE_NAME_MAX} required />
                            <button type="submit">{t.common.add}</button>
                        </form>
                        <Status text={status} error />
                    </>
                )}
                {devices.length === 0 ? (
                    <p class="muted">{t.dash.devices.none}</p>
                ) : (
                    <ul class="devices">
                        {devices.map((d) => <Row key={d.device_id} d={d} schedules={deviceScheduleCount(schedules, d.device_id)} pair={setPairing} note={note} />)}
                    </ul>
                )}
            </div>
            <Pairing device={readOnly ? null : pairing} onClose={() => setPairing(null)} />
        </>
    )
}
