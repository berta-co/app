import { useEffect, useRef, useState } from "hono/jsx/dom"
import { CirclePlay, EllipsisVertical, Settings } from "lucide"
import { LINK_VIDEO_URL } from "../../link-video"
import { env } from "../env"
import { tr } from "../i18n"
import { stores } from "../stores"
import { Icon } from "./Icon"

type Qr = { addData(s: string): void; make(): void; createSvgTag(o: { cellSize: number; margin: number; scalable: boolean }): string }
// The QR encoder is a vendored browser module served as-is (not bundled), loaded only when pairing starts.
const loadQr = async (): Promise<(type: number, level: string) => Qr> => {
    return (await import(env().assets.qrcode)).default
}

const STEP_ICONS: Record<string, typeof Settings> = { "{menu}": EllipsisVertical, "{settings}": Settings }

/** A pairing step with its `**bold**` words and `{menu}` / `{settings}` icons (format in src/i18n). */
const Step = ({ text }: { text: string }) => (
    <li>
        {text.split(/(\*\*[^*]+\*\*|\{menu\}|\{settings\})/).map((part) =>
            part.startsWith("**") ? <strong>{part.slice(2, -2)}</strong> : STEP_ICONS[part] ? <span class="key"><Icon icon={STEP_ICONS[part]!} size={16} /></span> : part,
        )}
    </li>
)

/** The pairing dialog: the worker streams QR codes over a WebSocket until the phone scans one. `device` is the one being paired (null = closed). */
export function Pairing({ device, onClose }: { device: { device_id: number; name: string } | null; onClose: () => void }) {
    const t = tr().dash.pairing
    const dialog = useRef<HTMLDialogElement>(null)
    const [qr, setQr] = useState("")
    const [status, setStatus] = useState("")

    useEffect(() => {
        const d = dialog.current!
        if (!device) return void (d.open && d.close())
        let ws: WebSocket | null = null
        let got = false
        setQr("")
        setStatus(t.connecting)
        if (!d.open) d.showModal()
        ws = new WebSocket(`${env().wsUrl}?device_id=${encodeURIComponent(device.device_id)}`)
        ws.onmessage = async (ev) => {
            const msg = JSON.parse(ev.data)
            if (msg.type === "qr") {
                got = true
                const make = await loadQr()
                const code = make(0, "M")
                code.addData(msg.qr)
                code.make()
                setQr(code.createSvgTag({ cellSize: 6, margin: 2, scalable: true }))
                setStatus(t.waiting)
            } else if (msg.type === "paired") {
                setQr("")
                setStatus(t.paired)
                void stores.devices.refetch()
                setTimeout(onClose, 800)
            } else if (msg.type === "error") {
                setQr("")
                setStatus(t.errors[msg.code] ?? t.errors.internal!)
            }
        }
        // Failed handshake (not logged in, already paired, too many pairings...) or a dropped connection.
        ws.onclose = () => { if (!got) setStatus((s) => (s === t.connecting ? t.noStart : s)) }
        return () => {
            ws!.onclose = null
            ws!.close()
        }
    }, [device?.device_id])

    return (
        <dialog id="pair" ref={dialog} onClose={onClose}>
            <div id="pair-qr" class="qr" dangerouslySetInnerHTML={{ __html: qr }}></div>
            <p id="pair-status" class="muted small" role="status">{status}</p>
            <h2 id="pair-title">{t.title(device?.name ?? null)}</h2>
            <ol class="pair-steps">
                {t.steps.map((step) => <Step text={step} />)}
            </ol>
            <p class="pair-warning small">{t.noCamera}</p>
            <p class="small"><a class="video-link" href={LINK_VIDEO_URL} target="_blank" rel="noopener"><Icon icon={CirclePlay} size={18} />{tr().common.linkVideo}</a></p>
            <div class="pair-actions">
                <button type="button" id="pair-close" class="secondary" onClick={() => dialog.current?.close()}>{tr().common.cancel}</button>
            </div>
        </dialog>
    )
}
