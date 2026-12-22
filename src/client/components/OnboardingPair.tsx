// The onboarding's pair step: a link code on phones (typed into WhatsApp on the same phone), a QR code on computers, and a toggle
// for the other one. Both end when the device is paired.
import { useEffect, useRef, useState } from "hono/jsx/dom"
import { Check, KeyRound, Repeat, QrCode as QrIcon } from "lucide"
import { ONBOARDING_PAIR_POLL_MS } from "../../limits"
import { tr } from "../i18n"
import { codeGroups, errorCode, pairMode, prefersCodePairing, type OnboardingApi, type OnboardingProps, type PairMode } from "../onboarding-api"
import { qrSvg } from "../qr"
import { env } from "../env"
import { Icon } from "./Icon"
import { QrCode, Step } from "./PairParts"

const pairError = (code: string | undefined): string => {
    const errors = tr().dash.onboarding.pair.errors
    return errors[code ?? ""] ?? errors.internal!
}

export function OnboardingPair({ api, state, onAdvance }: OnboardingProps) {
    const t = tr().dash.onboarding.pair
    const [deviceId, setDeviceId] = useState<number | null>(state.device_id)
    const [deviceError, setDeviceError] = useState("")
    const [prefersCode] = useState(prefersCodePairing)
    const [choice, setChoice] = useState<PairMode | null>(null)
    const [deviceAttempt, setDeviceAttempt] = useState(0)
    const mode = pairMode(prefersCode, choice)
    /** The trust screen comes first, on every visit to this step. */
    const [trusted, setTrusted] = useState(false)
    const [skipping, setSkipping] = useState(false)

    // Skipping is allowed once: the next step asks why, then this one comes back without the button.
    const skip = async () => {
        setSkipping(true)
        try {
            await api.skipPair()
            onAdvance()
        } catch {
            setSkipping(false)
        }
    }

    // A new user has no device yet: create the one to pair (again on Retry).
    useEffect(() => {
        if (deviceId !== null) return
        let live = true
        setDeviceError("")
        api.ensureDevice().then(
            (d) => live && setDeviceId(d.device_id),
            (e) => live && setDeviceError(pairError(errorCode(e))),
        )
        return () => void (live = false)
    }, [deviceAttempt])

    if (!trusted) {
        const proceed = () => {
            api.reportPair("continued", mode)
            setTrusted(true)
        }
        return (
            <section class="onb-step">
                <h1>{t.trustTitle}</h1>
                <p class="muted">{t.lead}</p>
                <ul class="onb-trust">
                    {t.trust.map((line) => <li><Icon icon={Check} size={20} /><span>{line}</span></li>)}
                </ul>
                <div class="onb-feature">
                    <p><Icon icon={Repeat} size={20} />{t.recurring}</p>
                    <ul class="onb-examples">
                        {t.recurringExamples.map((example) => <li>{example}</li>)}
                    </ul>
                </div>
                <div class="onb-feature">
                    <p>{t.worksWith}</p>
                    <ul class="onb-ais">
                        {([["ChatGPT", "openai"], ["Claude", "claude"], ["Gemini", "gemini"]] as const).map(([name, logo]) => <li><img src={env().assets[logo]} alt="" width="32" height="32" /><span>{name}</span></li>)}
                    </ul>
                </div>
                <button type="button" class="onb-primary" onClick={proceed}>{t.continue}</button>
            </section>
        )
    }

    return (
        <section class="onb-step">
            <h1>{t.title}</h1>
            {state.pair_skipped && <p class="onb-tip" role="note">{t.required}</p>}
            {deviceError ? (
                <>
                    <p class="onb-error" role="alert">{deviceError}</p>
                    <button type="button" class="onb-primary" onClick={() => setDeviceAttempt((n) => n + 1)}>{t.retry}</button>
                </>
            ) : deviceId === null ? (
                <p class="muted" role="status">{tr().dash.pairing.connecting}</p>
            ) : mode === "code" ? (
                <CodePairing api={api} deviceId={deviceId} phone={state.phone} onPaired={onAdvance} />
            ) : (
                <QrPairing api={api} deviceId={deviceId} onPaired={onAdvance} />
            )}
            <button type="button" class="onb-link" onClick={() => setChoice(mode === "code" ? "qr" : "code")}>
                <Icon icon={mode === "code" ? QrIcon : KeyRound} size={18} />
                {mode === "code" ? t.useQr : t.useCode}
            </button>
            {!state.pair_skipped && <button type="button" class="onb-link" disabled={skipping} onClick={skip}>{t.skip}</button>}
        </section>
    )
}

type Phase = "phone" | "asking" | "code"

/** The phone number, then the code in groups of four while the status is polled until WhatsApp links. */
export function CodePairing({ api, deviceId, phone: known, onPaired }: { api: OnboardingApi; deviceId: number; phone: string | null; onPaired: () => void }) {
    const t = tr().dash.onboarding.pair
    const [phone, setPhone] = useState(known ? `+${known}` : "")
    const [phase, setPhase] = useState<Phase>("phone")
    const [code, setCode] = useState("")
    const [error, setError] = useState("")
    const [copied, setCopied] = useState(false)
    const asked = useRef(false)

    const ask = async (e: Event) => {
        e.preventDefault()
        setError("")
        setPhase("asking")
        api.reportPair("asked", "code")
        try {
            const r = await api.pairCode(deviceId, phone)
            asked.current = true
            setCode(r.code)
            setCopied(false)
            setPhase("code")
            api.reportPair("shown", "code")
        } catch (err) {
            const c = errorCode(err)
            if (c === "already_paired") return onPaired()
            api.reportPair("failed", "code", c)
            setError(pairError(c))
            setPhase("phone")
        }
    }

    // While a code is shown: has it been typed in WhatsApp yet?
    useEffect(() => {
        if (phase !== "code") return
        let live = true
        let polling = false
        const poll = async () => {
            if (polling) return
            polling = true
            try {
                const s = await api.pairingStatus(deviceId)
                if (!live) return
                if (s.status === "paired") {
                    live = false
                    onPaired()
                } else if (s.status === "failed" || s.status === "none") {
                    api.reportPair("failed", "code", s.status === "none" ? "expired" : (s.error ?? "internal"))
                    setError(s.status === "none" ? t.expired : pairError(s.error))
                    setPhase("phone")
                }
            } catch {
                // A dropped request: the next poll asks again.
            } finally {
                polling = false
            }
        }
        const timer = setInterval(poll, ONBOARDING_PAIR_POLL_MS)
        return () => {
            live = false
            clearInterval(timer)
        }
    }, [phase, code])

    const copy = async () => {
        try {
            await navigator.clipboard.writeText(code)
            setCopied(true)
        } catch {
            // No clipboard (an old browser or a plain-http host): the code is on screen to type.
        }
    }

    if (phase === "code") {
        const steps = tr().dash.pairing.steps
        return (
            <div class="onb-pair">
                <h2>{t.codeTitle}</h2>
                <p class="onb-code" dir="ltr" aria-label={code}>
                    {codeGroups(code).map((g, i) => (i ? [<span class="onb-code-sep" aria-hidden="true">-</span>, <span>{g}</span>] : <span>{g}</span>))}
                </p>
                <button type="button" class="onb-primary" onClick={copy} aria-live="polite">{copied ? tr().common.copied : tr().common.copy}</button>
                <ol class="pair-steps">
                    {[...steps.slice(0, 3), t.codeStep].map((s) => <Step text={s} />)}
                </ol>
                <p class="pair-warning small">{t.codeWarning}</p>
                <p class="muted small" role="status">{t.waiting}</p>
                <button type="button" class="onb-link" onClick={() => setPhase("phone")}>{t.newCode}</button>
            </div>
        )
    }

    return (
        <form class="onb-pair" onSubmit={ask}>
            <label class="onb-field">
                <span>{t.phoneLabel}</span>
                <input type="tel" inputmode="tel" autocomplete="tel" dir="ltr" name="phone" required placeholder={t.phonePlaceholder} value={phone} onInput={(e: Event) => setPhone((e.target as HTMLInputElement).value)} />
            </label>
            {error && <p class="onb-error" role="alert">{error}</p>}
            <button type="submit" class="onb-primary" disabled={phase === "asking"} aria-busy={phase === "asking" ? "true" : undefined}>
                {phase === "asking" ? t.gettingCode : asked.current ? t.newCode : t.getCode}
            </button>
        </form>
    )
}

/** The QR codes the worker streams, until the phone scans one; a failure offers a new attempt. */
function QrPairing({ api, deviceId, onPaired }: { api: OnboardingApi; deviceId: number; onPaired: () => void }) {
    const t = tr().dash.onboarding.pair
    const p = tr().dash.pairing
    const [svg, setSvg] = useState("")
    const [status, setStatus] = useState("")
    const [error, setError] = useState("")
    const [attempt, setAttempt] = useState(0)

    useEffect(() => {
        let live = true
        setSvg("")
        setError("")
        setStatus(p.connecting)
        api.reportPair("asked", "qr")
        let shown = false
        const close = api.openQrSocket(deviceId, async (msg) => {
            if (msg.type === "qr") {
                const markup = await qrSvg(msg.qr)
                if (!live) return
                setSvg(markup)
                setStatus(p.waiting)
                // The code refreshes every few seconds: reported once.
                if (!shown) api.reportPair("shown", "qr")
                shown = true
            } else if (msg.type === "paired") {
                setSvg("")
                setStatus(p.paired)
                onPaired()
            } else {
                setSvg("")
                setStatus("")
                api.reportPair("failed", "qr", msg.code)
                setError(pairError(msg.code))
            }
        })
        return () => {
            live = false
            close()
        }
    }, [deviceId, attempt])

    return (
        <div class="onb-pair">
            <h2>{t.qrTitle}</h2>
            {error ? (
                <>
                    <p class="onb-error" role="alert">{error}</p>
                    <button type="button" class="onb-primary" onClick={() => setAttempt((n) => n + 1)}>{t.retry}</button>
                </>
            ) : (
                <>
                    <QrCode svg={svg} />
                    <p class="muted small" role="status">{status}</p>
                </>
            )}
            <ol class="pair-steps">
                {p.steps.map((s) => <Step text={s} />)}
            </ol>
            <p class="pair-warning small">{p.noCamera}</p>
        </div>
    )
}
