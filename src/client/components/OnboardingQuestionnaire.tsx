// The onboarding's questionnaire: the user's language survey, one card per question, with a visible Skip. No survey to answer means
// the step is skipped (the server records it).
import { useEffect, useState } from "hono/jsx/dom"
import type { SurveyQuestion } from "../../../db"
import { SURVEY_ANSWER_MAX } from "../../limits"
import { field, otherField } from "../../survey-fields"
import { ApiError } from "../api"
import { tr } from "../i18n"
import type { OnboardingProps } from "../onboarding-api"

/** The answers in the form, as the survey's fields: a list for multiple choice, else one value; empty answers are left out. */
function readForm(form: HTMLFormElement, questions: SurveyQuestion[]): Record<string, string | string[]> {
    const data = new FormData(form)
    const values = (name: string) => data.getAll(name).filter((v): v is string => typeof v === "string" && v.trim() !== "")
    const out: Record<string, string | string[]> = {}
    for (const q of questions) {
        const given = values(field(q))
        if (q.type === "multi") out[field(q)] = given
        else if (given[0] !== undefined) out[field(q)] = given[0]
        const other = values(otherField(q))[0]
        if (other !== undefined) out[otherField(q)] = other
    }
    return out
}

const Question = ({ q }: { q: SurveyQuestion }) => {
    const t = tr().survey
    return (
        <fieldset class="survey-question onb-question">
            <legend>
                {q.text} <span class="muted small">({q.required ? t.required : t.optional})</span>
            </legend>
            {q.type === "text" ? (
                <textarea name={field(q)} rows={3} maxlength={SURVEY_ANSWER_MAX} required={q.required}></textarea>
            ) : (
                q.options.map((o) => (
                    <label class="survey-choice">
                        <input type={q.type === "single" ? "radio" : "checkbox"} name={field(q)} value={o.id} required={q.required && q.type === "single"} />
                        <span>{o.text}</span>
                        {o.other && <input type="text" class="survey-other" name={otherField(q)} maxlength={SURVEY_ANSWER_MAX} placeholder={t.otherPlaceholder} aria-label={`${o.text}: ${t.otherPlaceholder}`} />}
                    </label>
                ))
            )}
        </fieldset>
    )
}

export function OnboardingQuestionnaire({ api, onAdvance }: OnboardingProps) {
    const t = tr().dash.onboarding.questionnaire
    const [questions, setQuestions] = useState<SurveyQuestion[] | null>(null)
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState("")

    // Only asked on this step: the server records a skip when there is nothing to answer.
    useEffect(() => {
        let live = true
        api.questions().then(
            (r) => {
                if (!live) return
                if ("skip" in r) onAdvance()
                else setQuestions(r.questions)
            },
            () => live && setError(t.failed),
        )
        return () => void (live = false)
    }, [])

    const skip = async () => {
        setBusy(true)
        setError("")
        try {
            await api.skipQuestionnaire()
            onAdvance()
        } catch {
            setError(t.failed)
            setBusy(false)
        }
    }

    const submit = async (e: Event) => {
        e.preventDefault()
        if (!questions) return
        setBusy(true)
        setError("")
        try {
            await api.answer(readForm(e.currentTarget as HTMLFormElement, questions))
            onAdvance()
        } catch (err) {
            // The survey went away meanwhile (404): nothing to answer, so the step is skipped.
            if (err instanceof ApiError && err.status === 404) return void (await skip())
            setError(err instanceof ApiError && err.status === 400 ? t.invalid : t.failed)
            setBusy(false)
        }
    }

    return (
        <section class="onb-step">
            <h1>{t.title}</h1>
            <p class="muted">{t.lead}</p>
            <form class="survey-form onb-form" onSubmit={submit}>
                {questions?.map((q) => <Question q={q} />)}
                {error && <p class="onb-error" role="alert">{error}</p>}
                {questions && <button type="submit" class="onb-primary" disabled={busy} aria-busy={busy ? "true" : undefined}>{t.continue}</button>}
            </form>
            <button type="button" class="onb-link" disabled={busy} onClick={skip}>{t.skip}</button>
        </section>
    )
}
