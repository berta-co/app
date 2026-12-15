// The onboarding's question after pairing was skipped: why. One choice (free text with "something else"); then pairing comes back,
// and cannot be skipped again.
import { useState } from "hono/jsx/dom"
import { PAIR_SKIP_REASONS, SURVEY_ANSWER_MAX } from "../../limits"
import { tr } from "../i18n"
import type { OnboardingProps } from "../onboarding-api"

export function OnboardingSkipReason({ api, onAdvance }: OnboardingProps) {
    const t = tr().dash.onboarding.skipReason
    const [reason, setReason] = useState("")
    const [other, setOther] = useState("")
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState("")

    const submit = async (e: Event) => {
        e.preventDefault()
        if (!reason || busy) return
        setBusy(true)
        setError("")
        try {
            await api.answerSkipReason(reason, reason === "other" ? other : undefined)
            onAdvance()
        } catch {
            setError(t.failed)
            setBusy(false)
        }
    }

    return (
        <section class="onb-step">
            <h1>{t.title}</h1>
            <p class="muted">{t.lead}</p>
            <form class="survey-form onb-form" onSubmit={submit}>
                <fieldset class="survey-question onb-question" aria-label={t.title}>
                    {PAIR_SKIP_REASONS.map((id) => (
                        <label class="survey-choice">
                            <input type="radio" name="reason" value={id} checked={reason === id} required onChange={() => setReason(id)} />
                            <span>{t.reasons[id]}</span>
                        </label>
                    ))}
                    {reason === "other" && <input type="text" class="survey-other" name="other" value={other} maxlength={SURVEY_ANSWER_MAX} placeholder={t.otherPlaceholder} aria-label={t.otherPlaceholder} onInput={(e: Event) => setOther((e.target as HTMLInputElement).value)} />}
                </fieldset>
                {error && <p class="onb-error" role="alert">{error}</p>}
                <button type="submit" class="onb-primary" disabled={busy || !reason} aria-busy={busy ? "true" : undefined}>{t.continue}</button>
            </form>
        </section>
    )
}
