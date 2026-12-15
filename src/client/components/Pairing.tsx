import { useEffect, useRef, useState } from "hono/jsx/dom"
import { CirclePlay, KeyRound, QrCode as QrIcon } from "lucide"
import { LINK_VIDEO_URL } from "../../link-video"
import { env } from "../env"
import { tr } from "../i18n"
import { pairMode, prefersCodePairing, realOnboardingApi, type PairMode } from "../onboarding-api"
import { qrSvg } from "../qr"
import { stores } from "../stores"
import { Icon } from "./Icon"
import { CodePairing } from "./OnboardingPair"
import { QrCode, Step } from "./PairParts"

/** The pairing dialog: a link code typed into WhatsApp on a phone, or the QR codes the worker streams over a WebSocket until one is scanned. `device` is the one being paired (null = closed). */
export function Pairing({ device, onClose }: { device: { device_id: number; name: string; phone_number?: string | null } | null; onClose: () => void }) {
    const t = tr().dash.pairing
    const o = tr().dash.onboarding.pair
    const [choice, setChoice] = useState<PairMode | null>(null)
    const mode = pairMode(prefersCodePairing(), choice)
    const dialog = useRef<HTMLDialogElement>(null)
    const [qr, setQr] = useState("")
    const [status, setStatus] = useState("")

    useEffect(() => {
        const d = dialog.current!
        if (!device) return void (d.open && d.close())
        if (!d.open) d.showModal()
        if (mode !== "qr") return
        let ws: WebSocket | null = null
        let got = false
        setQr("")
        setStatus(t.connecting)
        ws = new WebSocket(`${env().wsUrl}?device_id=${encodeURIComponent(device.device_id)}`)
        ws.onmessage = async (ev) => {
            const msg = JSON.parse(ev.data)
            if (msg.type === "qr") {
                got = true
                setQr(await qrSvg(msg.qr))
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
    }, [device?.device_id, mode])

    return (
        <dialog id="pair" ref={dialog} onClose={onClose}>
            <h2 id="pair-title">{t.title(device?.name ?? null)}</h2>
            {device && mode === "code" ? (
                <CodePairing api={realOnboardingApi} deviceId={device.device_id} phone={device.phone_number ?? null} onPaired={() => (void stores.devices.refetch(), onClose())} />
            ) : (
                <>
                    <QrCode id="pair-qr" svg={qr} />
                    <p id="pair-status" class="muted small" role="status">{status}</p>
                    <ol class="pair-steps">
                        {t.steps.map((step) => <Step text={step} />)}
                    </ol>
                    <p class="pair-warning small">{t.noCamera}</p>
                </>
            )}
            <button type="button" class="onb-link" onClick={() => setChoice(mode === "code" ? "qr" : "code")}>
                <Icon icon={mode === "code" ? QrIcon : KeyRound} size={18} />
                {mode === "code" ? o.useQr : o.useCode}
            </button>
            <p class="small"><a class="video-link" href={LINK_VIDEO_URL} target="_blank" rel="noopener"><Icon icon={CirclePlay} size={18} />{tr().common.linkVideo}</a></p>
            <div class="pair-actions">
                <button type="button" id="pair-close" class="secondary" onClick={() => dialog.current?.close()}>{tr().common.cancel}</button>
            </div>
        </dialog>
    )
}
