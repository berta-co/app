// The admin panel (/admin): one person's page for managing users. Web only (no API, no MCP tool), English only,
// server-rendered with plain forms. Only the account whose email is ADMIN_EMAIL gets in; for everyone else, and while the
// variable is unset, it does not exist (404). Writes are same-origin only (the CSRF check in src/app.tsx).
import { Hono, type Context } from "hono"
import type { Child } from "hono/jsx"
import { z } from "zod"
import { db } from "../db"
import { emailStats, type EmailRow } from "./admin-emails"
import { getFunnel, getSystemStats } from "./admin-stats"
import { asset } from "./assets"
import { grantCredits } from "./credits"
import { ALL_EMAILS, emailLimits, PACED_KINDS, setEmailLimits } from "./email-limits"
import { Layout } from "./layout"
import { ADMIN_ACTIVE_USERS_MAX, ADMIN_GRANT_MAX, ADMIN_LIMIT_MAX, ADMIN_NOTE_MAX, ANALYTICS_DAYS, BASE, EMAIL_DAILY_MAX, META_TEST_CODE_MAX, REMINDER_WINDOW_DAYS } from "./limits"
import { metaStatus, sendTestEvents, setTestCode, testCode } from "./meta"
import { getUsage, LABELS, setLimits, type Resource } from "./quota"
import { getSession } from "./session"
import { clientCountry, clientIp } from "./visitor"
import { said, surveyOverview, surveyResults } from "./surveys"
import { setMaxActive, waitlistStatus } from "./waitlist"

const RESOURCES = Object.keys(BASE) as Resource[]

async function isAdmin(userId: number): Promise<boolean> {
    const admin = process.env.ADMIN_EMAIL?.trim().toLowerCase()
    if (!admin) return false
    const user = await db.selectFrom("users").select("email").where("user_id", "=", userId).executeTakeFirst()
    return user?.email === admin
}

/** A whole number typed into a form field, between `min` and `max` (an empty field is not 0). */
const whole = (min: number, max: number) => z.string().trim().regex(/^\d+$/).transform(Number).pipe(z.number().int().min(min).max(max))
const maxUsersForm = z.object({ max: whole(0, ADMIN_ACTIVE_USERS_MAX) })
const creditsForm = z.object({ credits: whole(1, ADMIN_GRANT_MAX), note: z.string().trim().max(ADMIN_NOTE_MAX).default("") })

const testForm = z.object({ code: z.string().trim().regex(new RegExp(`^[A-Za-z0-9_-]{1,${META_TEST_CODE_MAX}}$`)) })

const day = (d: Date) => d.toISOString().slice(0, 10)

/** `?saved=1` / `?error=1`, set by the redirect after a write. */
const Outcome = ({ c }: { c: Context }) => (
    <>
        {c.req.query("saved") && <p class="admin-saved" role="status">Saved.</p>}
        {c.req.query("error") && <p class="error" role="alert">Not done: check what you typed.</p>}
    </>
)

/** The system in one line. */
const SystemStats = ({ s }: { s: Awaited<ReturnType<typeof getSystemStats>> }) => (
    <dl class="admin-stats">
        {([["Users", s.users], ["Paired devices", s.paired_devices], ["Users with a template", s.with_template], [`Messages sent, ${ANALYTICS_DAYS} days`, s.sent], [`Messages failed, ${ANALYTICS_DAYS} days`, s.failed]] as const).map(([label, value]) => (
            <div>
                <dt>{label}</dt>
                <dd>{value}</dd>
            </div>
        ))}
    </dl>
)

/** The funnel (src/admin-stats.ts), drawn by public/admin-funnel.js. */
const Funnel = ({ f }: { f: Awaited<ReturnType<typeof getFunnel>> }) => (
    <div class="admin-funnel">
        <svg id="funnel" viewBox="-100 -96 930 668" preserveAspectRatio="xMidYMin meet" role="img" aria-label="Sources flowing into a funnel from visit to purchase, with email paths leading back to the start" data-funnel={JSON.stringify(f.rows)} data-counting={f.visitsSince ? "yes" : "no"} />
        <script src={asset("/admin-funnel.js")} defer></script>
    </div>
)

/** Facebook ads (src/meta.ts): is it on, and test events for Events Manager. */
const FacebookAds = ({ status, code, ip, country }: { status: ReturnType<typeof metaStatus>; code: string | null; ip: string | null; country: string | null }) => (
    <details class="admin-pop">
        <summary>Facebook ads</summary>
        <div>
        <p class="muted small">Your IP address as the server sees it: {ip ?? "unknown"}, country: {country ?? "unknown"}</p>
        <p>
            {status.configured ? "Dataset and token are set." : "Dataset or token missing."} {status.live ? "Real visits are reported." : "Real visits are not reported here."}{" "}
            {status.reported ? "This visit would be reported: a signup always, a page view if it came from a Facebook link." : "This visit would not be reported (country in Europe or unknown, Global Privacy Control, or a bot)."}
        </p>
        <form method="post" action="/admin/meta-test" class="admin-form">
            <label>
                Test event code
                <input type="text" name="code" value={code ?? ""} maxlength={META_TEST_CODE_MAX} pattern="\s*[A-Za-z0-9_\-]+\s*" required />
            </label>
            <button type="submit">Send test events</button>
            {code && <button type="submit" name="stop" value="1" formnovalidate>Stop testing</button>}
        </form>
        <p class="muted small">
            The code is in Events Manager, "Test events". Sending also marks this browser's own events as tests for an hour, so you can check a real visit
            and signup: open <code>/en?fbclid=test</code>, then sign up with a new account. {code && <>This browser is using <code>{code}</code>.</>}
        </p>
        </div>
    </details>
)

/** Every survey (scripts/survey.ts), for reading its answers. */
const Surveys = ({ o }: { o: Awaited<ReturnType<typeof surveyOverview>> }) => (
    <details class="admin-pop">
        <summary>Surveys</summary>
        <div>
            {o.surveys.length === 0 && <p class="muted">None yet. Create one with <code>bun scripts/survey.ts surveys/&lt;file&gt;.json</code>.</p>}
            {o.surveys.map((s) => (
                <p><a href={`/admin/surveys/${s.survey_id}`}>{s.title}</a> <span class="muted small">{s.lang}, {s.open ? "open" : "closed"}, {s.responses} answered</span></p>
            ))}
        </div>
    </details>
)

const Page = ({ title, home, children }: { title: string; home?: boolean; children?: Child }) => (
    <Layout title={`${title} · berta.co admin`} path="/admin" app>
        <main class={home ? "admin admin-home" : "admin"}>{children}</main>
    </Layout>
)

export const admin = new Hono()

admin.use("*", async (c, next) => {
    const session = getSession(c)
    if (!session || !(await isAdmin(session.user_id))) return c.notFound()
    c.header("Cache-Control", "no-store")
    c.header("X-Robots-Tag", "noindex")
    await next()
})

admin.get("/", async (c) => {
    const status = await waitlistStatus()
    const stats = await getSystemStats()
    const funnel = await getFunnel()
    const mail = await emailStats()
    const allLimit = (await emailLimits()).get(ALL_EMAILS) ?? null
    const emails = await db.selectFrom("users").select("email").orderBy("email").execute()
    return c.html(
        <Page title="Admin" home>
            <Outcome c={c} />
            <div class="admin-columns">
                <div class="admin-left">
                    <Funnel f={funnel} />
                    <p class="muted small">
                        Last {ANALYTICS_DAYS} days, without your own account. {funnel.visitsSince ? `Visitors and sign-ups counted since ${funnel.visitsSince}.` : "Visitors are not counted yet."} Click a source to filter, Esc for all.
                    </p>
                </div>
                <div class="admin-right">
                    <form method="get" action="/admin/users" target="_blank" class="admin-form">
                        <label>
                            User (limits, credits), opens in a new tab
                            <input type="email" name="email" list="emails" required autocomplete="off" />
                        </label>
                        <datalist id="emails">
                            {emails.map((u) => <option value={u.email} />)}
                        </datalist>
                        <button type="submit">Open</button>
                    </form>
                    <form method="post" action="/admin/max-users" class="admin-form">
                        <label title="Waiting users are emailed an activation button once a day while spots are free; new accounts take a free spot at once. Lowering the number removes nobody.">
                            Max active users ({status.active} active, {status.waiting} waiting)
                            <input type="number" name="max" value={String(status.max)} min="0" max={String(ADMIN_ACTIVE_USERS_MAX)} required />
                        </label>
                        <button type="submit">Save</button>
                    </form>
                    <EmailTable rows={mail} allLimit={allLimit} />
                    <div class="admin-pops">
                        <Surveys o={await surveyOverview()} />
                        <FacebookAds status={metaStatus(c)} code={testCode(c)} ip={clientIp(c)} country={clientCountry(c)} />
                    </div>
                </div>
            </div>
            <SystemStats s={stats} />
        </Page>,
    )
})

/** How many emails wait and went, and the daily limits (src/email-limits.ts). */
const EmailTable = ({ rows, allLimit }: { rows: EmailRow[]; allLimit: number | null }) => {
    const limitInput = (kind: number, value: number | null, name: string) => (
        <input type="number" name={`limit_${kind}`} value={value === null ? "" : String(value)} min="0" max={String(EMAIL_DAILY_MAX)} placeholder="no limit" aria-label={`${name}: emails a day`} />
    )
    const sum = (of: (r: EmailRow) => number) => rows.reduce((t, r) => t + of(r), 0)
    return (
        <form method="post" action="/admin/emails" class="admin-emails">
            <table>
                <thead>
                    <tr><th>Email</th><th>Waiting</th><th>Today</th><th>In all</th><th>Per day</th></tr>
                </thead>
                <tbody>
                    <tr>
                        <th scope="row">All emails</th>
                        <td class="num">{sum((r) => r.pending ?? 0)}</td>
                        <td class="num">{sum((r) => r.today)}</td>
                        <td class="num">{sum((r) => r.total)}</td>
                        <td>{limitInput(ALL_EMAILS, allLimit, "All emails")}</td>
                    </tr>
                    {rows.map((r) => (
                        <tr>
                            <td>{r.name}</td>
                            <td class="num">{r.pending ?? "-"}</td>
                            <td class="num">{r.today}</td>
                            <td class="num">{r.total}</td>
                            <td>{r.paced ? limitInput(r.kind, r.limit, r.name) : <span class="muted small">sent at once</span>}</td>
                        </tr>
                    ))}
                </tbody>
            </table>
            <button type="submit">Save email limits</button>
            <p class="muted small">
                Per UTC day; empty = no limit, 0 = stop. "All emails" holds back only those with a field of their own. A setup reminder still waiting after {REMINDER_WINDOW_DAYS} days is dropped. "Today" counts from 2026-12-13.
            </p>
        </form>
    )
}

admin.post("/emails", async (c) => {
    const body = await c.req.parseBody()
    const limits: { kind: number; per_day: number | null }[] = []
    for (const kind of [ALL_EMAILS, ...PACED_KINDS]) {
        const typed = body[`limit_${kind}`]
        if (typed === undefined) continue
        if (typed === "") {
            limits.push({ kind, per_day: null })
            continue
        }
        const value = whole(0, EMAIL_DAILY_MAX).safeParse(typed)
        if (!value.success) return c.redirect("/admin?error=1", 303)
        limits.push({ kind, per_day: value.data })
    }
    await setEmailLimits(limits)
    return c.redirect("/admin?saved=1", 303)
})

/** The user looked up by email on the home page. */
admin.get("/users", async (c) => {
    const user = await db.selectFrom("users").select("user_id").where("email", "=", (c.req.query("email") ?? "").trim().toLowerCase()).executeTakeFirst()
    return c.redirect(user ? `/admin/users/${user.user_id}` : "/admin?error=1", 303)
})

admin.post("/max-users", async (c) => {
    const form = maxUsersForm.safeParse(await c.req.parseBody())
    if (!form.success) return c.redirect("/admin?error=1", 303)
    await setMaxActive(form.data.max)
    return c.redirect("/admin?saved=1", 303)
})

admin.post("/meta-test", async (c) => {
    const body = await c.req.parseBody()
    if (body.stop) {
        setTestCode(c, null)
        return c.redirect("/admin?saved=1", 303)
    }
    const form = testForm.safeParse(body)
    if (!form.success) return c.redirect("/admin?error=1", 303)
    setTestCode(c, form.data.code)
    const result = await sendTestEvents(c, form.data.code)
    return c.html(
        <Page title="Test events">
            <p><a href="/admin">Back</a></p>
            <h1>Test events</h1>
            <p class={result.ok ? "admin-saved" : "error"} role="status">{result.message}</p>
            <p class="muted">Sent with the code <code>{form.data.code}</code>. This browser's events are marked as tests for an hour.</p>
        </Page>,
    )
})

/** The user named in the path, or undefined. */
async function target(c: Context) {
    const id = c.req.param("id") ?? ""
    if (!/^\d{1,9}$/.test(id)) return undefined
    return db.selectFrom("users").select(["user_id", "email", "activated_at", "created_at"]).where("user_id", "=", Number(id)).executeTakeFirst()
}

admin.get("/users/:id", async (c) => {
    const user = await target(c)
    if (!user) return c.notFound()
    const usage = await getUsage(user.user_id)
    const action = `/admin/users/${user.user_id}`
    return c.html(
        <Page title={user.email}>
            <p><a href="/admin">Admin</a></p>
            <h1>{user.email}</h1>
            <p class="muted">User #{user.user_id}, {user.activated_at ? "active" : "waiting"}, joined {day(user.created_at)}.</p>
            <Outcome c={c} />
            <h2>Limits</h2>
            <form method="post" action={`${action}/limits`}>
                <table>
                    <thead>
                        <tr><th>Resource</th><th>Used</th><th>Free</th><th>Bought</th><th>Limit</th></tr>
                    </thead>
                    <tbody>
                        {RESOURCES.map((r) => (
                            <tr>
                                <td>{LABELS[r]}</td>
                                <td>{usage[r].used}</td>
                                <td>{BASE[r]}</td>
                                <td>{usage[r].purchased}</td>
                                <td>
                                    <input type="hidden" name={`was_${r}`} value={String(usage[r].limit)} />
                                    <input type="number" name={r} value={String(usage[r].limit)} min="0" max={String(ADMIN_LIMIT_MAX)} required aria-label={`${LABELS[r]} limit`} />
                                </td>
                            </tr>
                        ))}
                    </tbody>
                </table>
                <button type="submit">Save limits</button>
            </form>
            <p class="muted small">Later purchases add to the limit set here. A limit below what is used deletes nothing: the user just cannot add more.</p>
            <h2>Credits</h2>
            <p>{usage.credits.balance} left of {usage.credits.granted} granted ({usage.credits.sent} sent).</p>
            <form method="post" action={`${action}/credits`} class="admin-form">
                <label>
                    Credits to gift
                    <input type="number" name="credits" min="1" max={String(ADMIN_GRANT_MAX)} required />
                </label>
                <label>
                    Note (the user sees it)
                    <input type="text" name="note" maxlength={ADMIN_NOTE_MAX} />
                </label>
                <button type="submit">Gift credits</button>
            </form>
        </Page>,
    )
})

admin.post("/users/:id/limits", async (c) => {
    const user = await target(c)
    if (!user) return c.notFound()
    const body = await c.req.parseBody()
    const back = `/admin/users/${user.user_id}`
    const wanted: Partial<Record<Resource, number>> = {}
    for (const r of RESOURCES) {
        // Only what was changed on the page: saving one limit must not undo a purchase made while the page was open.
        if (body[r] === body[`was_${r}`]) continue
        const value = whole(0, ADMIN_LIMIT_MAX).safeParse(body[r])
        if (!value.success) return c.redirect(`${back}?error=1`, 303)
        wanted[r] = value.data
    }
    await setLimits(user.user_id, wanted)
    return c.redirect(`${back}?saved=1`, 303)
})

admin.post("/users/:id/credits", async (c) => {
    const user = await target(c)
    if (!user) return c.notFound()
    const back = `/admin/users/${user.user_id}`
    const form = creditsForm.safeParse(await c.req.parseBody())
    if (!form.success) return c.redirect(`${back}?error=1`, 303)
    await grantCredits(user.user_id, form.data.credits, form.data.note || undefined)
    return c.redirect(`${back}?saved=1`, 303)
})

admin.get("/surveys/:id", async (c) => {
    const id = c.req.param("id") ?? ""
    const results = /^\d{1,9}$/.test(id) ? await surveyResults(Number(id)) : undefined
    if (!results) return c.notFound()
    const { survey, responses, tally } = results
    return c.html(
        <Page title={survey.title}>
            <p><a href="/admin">Admin</a></p>
            <h1>{survey.title}</h1>
            <p class="muted">Survey #{survey.survey_id}, {survey.lang}, {survey.open ? "open" : "closed"}, {survey.credits} credits each, {responses.length} answered. <a href={`/${survey.lang}/survey/${survey.survey_id}`}>The page</a></p>
            <h2>Per question</h2>
            {tally.map((t) => (
                <section>
                    <h3>{t.question.text}</h3>
                    <p class="muted small">{t.answered} of {responses.length} answered</p>
                    {t.options.length > 0 && (
                        <table>
                            <tbody>
                                {t.options.map((o) => (
                                    <tr><td>{o.option.text}</td><td class="num">{o.count}</td></tr>
                                ))}
                            </tbody>
                        </table>
                    )}
                </section>
            ))}
            <h2>Responses</h2>
            <table>
                <thead>
                    <tr><th>User</th><th>Date</th>{survey.questions.map((q) => <th>{q.text}</th>)}</tr>
                </thead>
                <tbody>
                    {responses.map((r) => (
                        <tr>
                            <td><a href={`/admin/users/${r.user_id}`}>#{r.user_id} {r.email}</a></td>
                            <td>{day(r.created_at)}</td>
                            {survey.questions.map((q) => <td>{said(q, r.answers[q.id])}</td>)}
                        </tr>
                    ))}
                </tbody>
            </table>
        </Page>,
    )
})
