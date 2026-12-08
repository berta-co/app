// A survey's page, /<lang>/survey/<id>: the survey's own language wins. Anyone can read it; answering needs a session (an anonymous
// visitor logs in and comes back) and an active account. Not for search engines. Logic and storage: src/surveys.ts.
import { Hono, type Context } from "hono"
import { db, type SurveyQuestion } from "../db"
import type { Lang } from "./i18n"
import { langs } from "./i18n/langs"
import { Layout } from "./layout"
import { LoginButton, LoginScript } from "./login"
import type { LangEnv } from "./pages"
import { getSession } from "./session"
import { SURVEY_ANSWER_MAX } from "./limits"
import { field, getSurvey, otherField, submitSurvey, unavailable, type SurveyRow } from "./surveys"
import { isActive } from "./waitlist"

export const surveyPage = new Hono<LangEnv>()

type Values = Record<string, unknown>
const listed = (v: unknown): string[] => (Array.isArray(v) ? v : v === undefined ? [] : [v]).filter((x): x is string => typeof x === "string")

const Question = ({ q, values, lang }: { q: SurveyQuestion; values: Values; lang: Lang }) => {
    const t = langs[lang].survey
    const given = listed(values[field(q)])
    return (
        <fieldset class="survey-question">
            <legend>
                {q.text} <span class="muted small">({q.required ? t.required : t.optional})</span>
            </legend>
            {q.type === "text" ? (
                <textarea name={field(q)} rows={4} maxlength={SURVEY_ANSWER_MAX} required={q.required}>{given[0] ?? ""}</textarea>
            ) : (
                q.options.map((o) => (
                    <label class="survey-choice">
                        <input type={q.type === "single" ? "radio" : "checkbox"} name={field(q)} value={o.id} checked={given.includes(o.id)} required={q.required && q.type === "single"} />
                        <span>{o.text}</span>
                        {o.other && <input type="text" class="survey-other" name={otherField(q)} maxlength={SURVEY_ANSWER_MAX} value={listed(values[otherField(q)])[0] ?? ""} placeholder={t.otherPlaceholder} aria-label={`${o.text}: ${t.otherPlaceholder}`} />}
                    </label>
                ))
            )}
        </fieldset>
    )
}

const page = (c: Context<LangEnv>, survey: NonNullable<SurveyRow>, body: { error?: string; notice?: string; form?: Values; login?: boolean; dashboard?: boolean }, status: 200 | 400 = 200) => {
    const lang = survey.lang
    const t = langs[lang].survey
    c.header("X-Robots-Tag", "noindex")
    c.header("Cache-Control", "no-store")
    return c.html(
        <Layout title={survey.title} path={`/survey/${survey.survey_id}`} lang={lang}>
            <main class="doc">
                <article class="survey">
                    <h1>{survey.title}</h1>
                    {survey.intro && <p class="muted">{survey.intro}</p>}
                    {body.error && <p class="error" role="alert">{body.error}</p>}
                    {body.notice && <p role="status">{body.notice}</p>}
                    {body.dashboard && <p><a class="button" href={`/${lang}/dash`}>{t.dashboard}</a></p>}
                    {body.form && (
                        <form method="post" action={`/${lang}/survey/${survey.survey_id}`} class="survey-form">
                            {survey.questions.map((q) => <Question q={q} values={body.form!} lang={lang} />)}
                            {survey.credits > 0 && <p class="survey-reward">{t.reward(survey.credits)}</p>}
                            <button type="submit">{t.send}</button>
                            <p class="muted small">{t.privacy}</p>
                        </form>
                    )}
                    {body.login && (
                        <>
                            <p class="muted small">{t.privacy}</p>
                            {survey.credits > 0 && <p class="survey-reward">{t.reward(survey.credits)}</p>}
                            <p><LoginButton href={`/login?next=/${lang}/survey/${survey.survey_id}`} popup lang={lang} /></p>
                        </>
                    )}
                </article>
            </main>
            {body.login && <LoginScript />}
        </Layout>,
        status,
    )
}

/** The survey in the path, or undefined. */
const surveyOf = async (c: Context<LangEnv>) => {
    const id = c.req.param("id") ?? ""
    return /^\d{1,9}$/.test(id) ? getSurvey(Number(id)) : undefined
}

const MESSAGES = (lang: Lang) => ({ closed: langs[lang].survey.closed, full: langs[lang].survey.full, answered: langs[lang].survey.answered })

surveyPage.get("/:id", async (c) => {
    const survey = await surveyOf(c)
    if (!survey) return c.notFound()
    const lang = c.get("lang")
    // The survey is written in one language, so that is the page's.
    if (survey.lang !== lang) return c.redirect(`/${survey.lang}/survey/${survey.survey_id}`, 302)
    const session = getSession(c)
    if (!session) return page(c, survey, { login: true })
    if (!(await isActive(session.user_id))) return c.redirect(`/${lang}/waitlist`)
    const t = langs[lang].survey
    const why = await unavailable(survey, session.user_id)
    if (why === "answered") {
        const mine = await db.selectFrom("survey_responses").select("credits").where("survey_id", "=", survey.survey_id).where("user_id", "=", session.user_id).executeTakeFirstOrThrow()
        const notice = c.req.query("done") ? (mine.credits > 0 ? t.thanksCredits(mine.credits) : t.thanks) : t.answered
        return page(c, survey, { notice, dashboard: true })
    }
    if (why) return page(c, survey, { notice: MESSAGES(lang)[why] })
    return page(c, survey, { form: {} })
})

surveyPage.post("/:id", async (c) => {
    const survey = await surveyOf(c)
    if (!survey) return c.notFound()
    const lang = c.get("lang")
    const home = `/${survey.lang}/survey/${survey.survey_id}`
    const session = getSession(c)
    if (!session) return c.redirect(`/login?next=${encodeURIComponent(home)}`)
    if (!(await isActive(session.user_id))) return c.redirect(`/${lang}/waitlist`)
    const form = await c.req.parseBody({ all: true }).catch(() => ({}) as Values)
    const result = await submitSurvey(session.user_id, survey.survey_id, form)
    if (result === "done") return c.redirect(`${home}?done=1`, 303)
    if (result === "invalid") return page(c, survey, { error: langs[survey.lang].survey.invalid, form }, 400)
    return c.redirect(home, 303)
})
