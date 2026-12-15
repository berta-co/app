// The onboarding's questions: the user's language survey, one question per screen, each saved when answered (the server reports it).
// Ticking a computer on a phone, in the question about devices, shows that pairing is easier there. The user cannot
// skip it; only when there is no survey to answer (or it went away) is the step skipped, and the server records that.
import { useEffect, useState } from "hono/jsx/dom"
import type { SurveyQuestion } from "../../../db"
import { SURVEY_ANSWER_MAX } from "../../limits"
import { field, otherField } from "../../survey-fields"
import { ApiError } from "../api"
import { tr } from "../i18n"
import { computerTip, prefersCodePairing, type OnboardingProps } from "../onboarding-api"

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

type Answers = Record<string, string | string[]>

const Question = ({ q, given }: { q: SurveyQuestion; given: Answers }) => {
    const chosen = [given[field(q)] ?? []].flat()
    const other = given[otherField(q)]
    const t = tr().survey
    const hint = tr().dash.onboarding.questionnaire.chooseAll
    return (
        <fieldset class="survey-question onb-question">
            <legend>
                {q.text} <span class="muted small">({q.required ? t.required : t.optional})</span>
            </legend>
            {q.type === "multi" && <p class="muted small">{hint}</p>}
            {q.type === "text" ? (
                <textarea name={field(q)} rows={3} maxlength={SURVEY_ANSWER_MAX} required={q.required}>{chosen[0] ?? ""}</textarea>
            ) : (
                q.options.map((o) => (
                    <label class="survey-choice">
                        <input type={q.type === "single" ? "radio" : "checkbox"} name={field(q)} value={o.id} checked={chosen.includes(o.id)} required={q.required && q.type === "single"} />
                        <span>{o.text}</span>
                        {o.other && <input type="text" class="survey-other" name={otherField(q)} value={typeof other === "string" ? other : ""} maxlength={SURVEY_ANSWER_MAX} placeholder={t.otherPlaceholder} aria-label={`${o.text}: ${t.otherPlaceholder}`} />}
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
    const [index, setIndex] = useState(0)
    const [answers, setAnswers] = useState<Answers>({})
    const [onPhone] = useState(prefersCodePairing)

    // Only asked on this step: the server records a skip when there is nothing to answer.
    useEffect(() => {
        let live = true
        api.questions().then(
            (r) => {
                if (!live) return
                if ("skip" in r) onAdvance()
                else {
                    // A reload resumes at the first question not answered yet.
                    setIndex(Math.max(0, r.questions.findIndex((x) => !r.answered.includes(x.id))))
                    setQuestions(r.questions)
                }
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

    // Saves this question's answer at once; the answer to the last required one ends the step.
    const send = async (q: SurveyQuestion, values: Answers, last: boolean) => {
        setBusy(true)
        setError("")
        try {
            const { done } = await api.answer(q.id, Object.fromEntries(Object.entries(values).filter(([k]) => k === field(q) || k === otherField(q))))
            if (done || last) return void onAdvance()
            setIndex(index + 1)
            setBusy(false)
        } catch (err) {
            // The survey went away meanwhile (404): nothing to answer, so the step is skipped.
            if (err instanceof ApiError && err.status === 404) return void (await skip())
            setError(err instanceof ApiError && err.status === 400 ? t.invalid : t.failed)
            setBusy(false)
        }
    }

    // Continue saves this question's answer and shows the next one.
    const submit = (e: Event) => {
        e.preventDefault()
        if (!questions || busy) return
        const q = questions[index]!
        const values = { ...answers, ...readForm(e.currentTarget as HTMLFormElement, [q]) }
        // A checkbox group cannot be `required` in HTML: at least one choice in each required question is checked here (the server checks too).
        if (q.required && q.type === "multi" && !values[field(q)]?.length) return void setError(t.invalid)
        setAnswers(values)
        void send(q, values, index === questions.length - 1)
    }

    // Keeps each tick as it happens, so that the tip below follows the choices.
    const change = (e: Event) => {
        const form = e.currentTarget as HTMLFormElement
        setAnswers({ ...answers, ...readForm(form, [questions![index]!]) })
    }
    const q = questions?.[index]
    const tip = !!q && computerTip(q.id, [answers[field(q)] ?? []].flat(), onPhone)

    // Going back keeps what was typed on this screen too.
    const back = (e: Event) => {
        const form = (e.currentTarget as HTMLElement).closest("form") as HTMLFormElement
        setAnswers({ ...answers, ...readForm(form, [questions![index]!]) })
        setError("")
        setIndex(index - 1)
    }

    return (
        <section class="onb-step">
            <h1>{t.title}</h1>
            <p class="muted">{t.lead}</p>
            {questions && <p class="muted small onb-position">{t.position(index + 1, questions.length)}</p>}
            {questions && (
                <form class="survey-form onb-form" key={index} onSubmit={submit} onChange={change}>
                    <Question q={questions[index]!} given={answers} />
                    {tip && <p class="onb-tip" role="status">{t.computerTip}</p>}
                    {error && <p class="onb-error" role="alert">{error}</p>}
                    <button type="submit" class="onb-primary" disabled={busy} aria-busy={busy ? "true" : undefined}>{t.continue}</button>
                    {index > 0 && <button type="button" class="onb-link" disabled={busy} onClick={back}>{t.back}</button>}
                </form>
            )}
            {!questions && error && <p class="onb-error" role="alert">{error}</p>}
        </section>
    )
}
