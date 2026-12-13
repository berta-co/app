// The onboarding's last step: a test message from the user's WhatsApp to themselves. A failure offers a retry and, then only, Skip;
// "too soon" is the cooldown between two tests, not a failure, and a logged-out device goes back to pairing.
import { useState } from "hono/jsx/dom"
import { tr } from "../i18n"
import { testAfterFailure, type OnboardingProps } from "../onboarding-api"

type Result = { ok: true } | { error: string } | null

export function OnboardingTest({ api, state, onAdvance, done }: OnboardingProps & { done?: boolean }) {
    const t = tr().dash.onboarding.test
    const [result, setResult] = useState<Result>(null)
    const [failed, setFailed] = useState(false)
    const [busy, setBusy] = useState(false)
    const [skipError, setSkipError] = useState("")

    const send = async () => {
        setBusy(true)
        setSkipError("")
        const r: Result = await api.sendTest().catch(() => ({ error: "unavailable" }))
        // The WhatsApp was logged out: the server's step is pairing again, so the host fetches it.
        if ("error" in r && r.error === "device_not_paired") return onAdvance()
        setResult(r)
        if (testAfterFailure(r)) setFailed(true)
        setBusy(false)
    }

    const skip = async () => {
        setBusy(true)
        try {
            await api.skipTest()
            onAdvance()
        } catch {
            setSkipError(t.errors.not_failed!)
            setBusy(false)
        }
    }

    // `done`: the server already counts the test as passed (the host keeps this screen until Continue), so a remount keeps the success state.
    const sent = !!done || (!!result && "ok" in result)
    const error = result && "error" in result ? (t.errors[result.error] ?? t.errors.send_failed!) : ""

    return (
        <section class="onb-step">
            <h1>{t.title}</h1>
            <p class="muted">{t.lead(state.phone)}</p>
            {sent ? (
                <>
                    <p class="onb-sent" role="status">{t.sent}</p>
                    <button type="button" class="onb-primary" onClick={onAdvance}>{t.continue}</button>
                </>
            ) : (
                <>
                    {error && <p class={result && "error" in result && result.error === "too_soon" ? "onb-wait" : "onb-error"} role="alert">{error}</p>}
                    <button type="button" class="onb-primary" disabled={busy} aria-busy={busy ? "true" : undefined} onClick={send}>
                        {busy ? t.sending : failed ? t.retry : t.send}
                    </button>
                    {failed && (
                        <>
                            <p class="muted small">{t.skipHint}</p>
                            {skipError && <p class="onb-error" role="alert">{skipError}</p>}
                            <button type="button" class="onb-link" disabled={busy} onClick={skip}>{t.skip}</button>
                        </>
                    )}
                </>
            )}
        </section>
    )
}
