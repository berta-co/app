// Public feedback page: anyone can read; posting, voting and deleting need a session (anonymous POSTs go to login and come back).
import { Hono, type Context } from "hono"
import { FEEDBACK_TYPES, type FeedbackTypeName } from "../db"
import { langs } from "./i18n/langs"
import type { LangEnv } from "./pages"
import { ZodError } from "zod"
import { NotFoundError, deleteFeedback, listFeedback, markFeedbackSeen, sendFeedback, voteFeedback } from "./api"
import { FEEDBACK_MAX, FEEDBACK_PER_USER } from "./limits"
import { Layout } from "./layout"
import { LimitError } from "./quota"
import { LoginButton, LoginScript } from "./login"
import { getSession } from "./session"
import { Trash2 } from "lucide";
import { Icon } from "./icons";

export const feedbackPage = new Hono<LangEnv>()

/** The type the list is filtered by (`?type=`); undefined, which shows everything, for none or an unknown one. */
const filterOf = (c: Context<LangEnv>) => FEEDBACK_TYPES.find((name) => name === c.req.query("type"))
const query = (type: FeedbackTypeName | undefined) => (type ? `?type=${type}` : "")

feedbackPage.get("/", async (c) => {
    const lang = c.get("lang")
    const t = langs[lang].feedback
    const LOGIN = `/login?next=/${lang}/feedback`
    const MESSAGES: Record<string, string> = { limit: t.limit(FEEDBACK_PER_USER), invalid: t.invalid }
    const session = getSession(c)
    const userId = session?.user_id ?? null
    const type = filterOf(c)
    const { feedback, remaining } = await listFeedback(userId, type)
    const home = `/${lang}/feedback`
    // Visiting the page clears the dashboard menu dot (after the list was read).
    if (userId !== null) await markFeedbackSeen(userId)
    const error = MESSAGES[c.req.query("error") ?? ""]
    return c.html(
        <Layout title={langs[lang].pageTitle(t.title)} description={t.description} path="/feedback" lang={lang}>
            <main class="doc">
                <article class="feedback">
                    <h1>{t.title}</h1>
                    <p class="muted">{t.intro}</p>
                    {error && <p class="error">{error}</p>}
                    {userId === null ? (
                        <>
                            <form class="feedback-form">
                                <textarea rows={3} disabled placeholder={t.loginPlaceholder}></textarea>
                                <button type="button" disabled>{t.send}</button>
                            </form>
                            <p>
                                <LoginButton href={LOGIN} popup lang={lang} />
                            </p>
                        </>
                    ) : (
                        <form method="post" action={`/${lang}/feedback`} class="feedback-form">
                            <textarea name="body" rows={3} maxlength={FEEDBACK_MAX} required placeholder={t.bodyPlaceholder} disabled={remaining === 0}></textarea>
                            <select name="type" required aria-label={t.type} disabled={remaining === 0}>
                                <option value="" selected disabled>{t.type}</option>
                                {FEEDBACK_TYPES.map((name) => (
                                    <option value={name}>{t.types[name]}</option>
                                ))}
                            </select>
                            <button type="submit" disabled={remaining === 0}>{t.send}</button>
                            <span class="muted small">{t.left(remaining, FEEDBACK_PER_USER)}</span>
                        </form>
                    )}
                    <nav class="feedback-filter" aria-label={t.filter}>
                        <a href={home} aria-current={type ? undefined : "true"}>{t.all}</a>
                        {FEEDBACK_TYPES.map((name) => (
                            <a class={`ft-${name}`} href={`${home}?type=${name}`} rel="nofollow" aria-current={name === type ? "true" : undefined}>{t.types[name]}</a>
                        ))}
                    </nav>
                    {feedback.length === 0 && <p class="muted">{type ? t.noneOfType : t.none}</p>}
                    <ul class="feedback-list">
                        {feedback.map((f) => (
                            <li>
                                <span class={`badge ft-${f.type}`}>{t.types[f.type]}</span>
                                <p class="body">{f.body}</p>
                                <div class="row">
                                    {userId === null ? (
                                        <button type="button" class="secondary" disabled title={t.loginToVote}>▲ {f.votes}</button>
                                    ) : (
                                        <form method="post" action={`${home}/${f.feedback_id}/vote${query(type)}`}>
                                            <input type="hidden" name="vote" value={f.voted ? "0" : "1"} />
                                            <button type="submit" class={f.voted ? "" : "secondary"} aria-pressed={f.voted ? "true" : "false"}>
                                                ▲ {f.votes}
                                            </button>
                                        </form>
                                    )}
                                    <span class="muted small">{f.created_at.toISOString().slice(0, 10)}{f.mine ? ` · ${t.yours}` : ""}</span>
                                    {f.mine && (
                                        <form class="delete" method="post" action={`${home}/${f.feedback_id}/delete${query(type)}`}>
                                            <button type="submit" class="danger icon-only" aria-label={langs[lang].common.delete} title={langs[lang].common.delete}>
                                                <Icon icon={Trash2} />
                                            </button>
                                        </form>
                                    )}
                                </div>
                            </li>
                        ))}
                    </ul>
                </article>
            </main>
            {userId === null && <LoginScript />}
        </Layout>,
    )
})

/**
 * Runs a write for the signed-in user; anonymous visitors go to login and come back here. `back` is the query of the page
 * to return to after it worked.
 */
const write = (fn: (userId: number, form: Record<string, unknown>, id: string) => Promise<unknown>, back: (c: Context<LangEnv>) => string = () => "") => async (c: Context<LangEnv>) => {
    const session = getSession(c)
    const home = `/${c.get("lang")}/feedback`
    if (!session) return c.redirect(`/login?next=${encodeURIComponent(home)}`)
    const form = await c.req.parseBody().catch(() => ({}))
    try {
        await fn(session.user_id, form, c.req.param("id") ?? "")
    } catch (err) {
        if (err instanceof LimitError) return c.redirect(`${home}?error=limit`)
        if (err instanceof ZodError) return c.redirect(`${home}?error=invalid`)
        if (!(err instanceof NotFoundError)) throw err
    }
    return c.redirect(home + back(c))
}

/** Voting and deleting return to the filtered list; a new feedback shows the whole list, so it is there whatever its type. */
const sameFilter = (c: Context<LangEnv>) => query(filterOf(c))

feedbackPage.post("/", write((userId, form) => sendFeedback(userId, { body: form.body, type: form.type })))
feedbackPage.post("/:id/vote", write((userId, form, id) => voteFeedback(userId, { feedback_id: id, vote: form.vote !== "0" }), sameFilter))
feedbackPage.post("/:id/delete", write((userId, _form, id) => deleteFeedback(userId, { feedback_id: id }), sameFilter))
