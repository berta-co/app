// The admin panel (/admin): one person's page for managing users. Web only (no API, no MCP tool), English only,
// server-rendered with plain forms. Only the account whose email is ADMIN_EMAIL gets in; for everyone else, and while the
// variable is unset, it does not exist (404). Writes are same-origin only (the CSRF check in src/app.tsx).
import { Hono, type Context } from "hono"
import type { Child } from "hono/jsx"
import { z } from "zod"
import { sql } from "kysely"
import { db } from "../db"
import { getOnboardingFunnel, getSystemStats } from "./admin-stats"
import { grantCredits } from "./credits"
import { Layout } from "./layout"
import { ADMIN_ACTIVE_USERS_MAX, ADMIN_GRANT_MAX, ADMIN_LIMIT_MAX, ADMIN_NOTE_MAX, ADMIN_QUEUE_LATE_MS, ANALYTICS_DAYS, BASE, META_TEST_CODE_MAX } from "./limits"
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
        {c.req.query("error") && <p class="error" role="alert">Not saved: check what you typed.</p>}
    </>
)

/** How many rows of `table` the user of the outer `users` row has (all of them: unpaired devices and finished schedules too). */
const owned = (table: "devices" | "contacts" | "schedules" | "group_schedules") => sql<string>`(select count(*) from ${sql.table(table)} t where t.user_id = users.user_id)`

/** A group of system numbers. */
const Stats = ({ title, items }: { title: string; items: [label: string, value: number][] }) => (
    <section>
        <h3>{title}</h3>
        <dl>
            {items.map(([label, value]) => (
                <>
                    <dt>{label}</dt>
                    <dd>{value}</dd>
                </>
            ))}
        </dl>
    </section>
)

const SystemStats = ({ s }: { s: Awaited<ReturnType<typeof getSystemStats>> }) => (
    <>
        <h2>System</h2>
        <div class="admin-stats">
            <Stats title="Users" items={[["Total", s.users], [`New in ${ANALYTICS_DAYS} days`, s.new_users], ["With a paired device", s.users_with_paired_device]]} />
            <Stats title="Content" items={[["Paired devices", s.paired_devices], ["All devices", s.devices], ["Contacts", s.contacts], ["Templates", s.templates], ["Active schedules", s.active_schedules]]} />
            <Stats title={`Messages, last ${ANALYTICS_DAYS} days`} items={[["Sent", s.sent], ["Failed", s.failed], ["Numbers that opted out", s.opt_outs]]} />
            <Stats title="Queue" items={[["Queued", s.queued], [`Late (over ${ADMIN_QUEUE_LATE_MS / 60_000} min)`, s.late]]} />
            <Stats title="Purchases" items={[["All time", s.purchases], [`Last ${ANALYTICS_DAYS} days`, s.recent_purchases], ["Paying users", s.paying_users]]} />
        </div>
        {s.errors.length > 0 && (
            <>
                <h3>Common send errors, last {ANALYTICS_DAYS} days</h3>
                <table>
                    <thead>
                        <tr><th>Error</th><th>Messages</th></tr>
                    </thead>
                    <tbody>
                        {s.errors.map((e) => (
                            <tr><td>{e.error}</td><td>{e.count}</td></tr>
                        ))}
                    </tbody>
                </table>
            </>
        )}
    </>
)

/** Onboarding funnel (src/onboarding.ts): users of the last ANALYTICS_DAYS days that reached each step. */
const OnboardingFunnel = ({ f }: { f: Awaited<ReturnType<typeof getOnboardingFunnel>> }) => {
    const rows: [string, number][] = [
        ["Signed up", f.signed_up],
        ["Paired", f.paired],
        ["Questionnaire answered", f.questionnaire],
        ["Questionnaire skipped", f.questionnaire_skipped],
        ["Test sent", f.test_sent],
        ["Test skipped", f.test_skipped],
        ["Done", f.done],
    ]
    return (
        <>
            <h2>Onboarding, signed up in the last {ANALYTICS_DAYS} days</h2>
            <table>
                <thead>
                    <tr><th>Step</th><th>Users</th><th>% of signed up</th></tr>
                </thead>
                <tbody>
                    {rows.map(([label, n]) => (
                        <tr><td>{label}</td><td>{n}</td><td>{f.signed_up ? Math.round((n / f.signed_up) * 100) : 0}%</td></tr>
                    ))}
                </tbody>
            </table>
        </>
    )
}

/** Facebook ads (src/meta.ts): is it on, and test events for Events Manager. */
const FacebookAds = ({ status, code }: { status: ReturnType<typeof metaStatus>; code: string | null }) => (
    <>
        <h2>Facebook ads</h2>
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
    </>
)

/** Every survey (scripts/survey.ts) with how many users answered. */
const Surveys = ({ o }: { o: Awaited<ReturnType<typeof surveyOverview>> }) => (
    <>
        <h2>Surveys</h2>
        {o.surveys.length === 0 ? (
            <p class="muted">None yet. Create one with <code>bun scripts/survey.ts surveys/&lt;file&gt;.json</code>.</p>
        ) : (
            <table>
                <thead>
                    <tr><th>#</th><th>Title</th><th>Lang</th><th>State</th><th>Answered</th><th>Of active users</th><th>Emails sent</th><th>Answered after email</th><th>Credits given</th></tr>
                </thead>
                <tbody>
                    {o.surveys.map((s) => (
                        <tr>
                            <td>{s.survey_id}</td>
                            <td><a href={`/admin/surveys/${s.survey_id}`}>{s.title}</a></td>
                            <td>{s.lang}</td>
                            <td>{s.open ? "open" : "closed"}</td>
                            <td class="num">{s.responses}{s.max_responses !== null ? ` / ${s.max_responses}` : ""}</td>
                            <td class="num">{o.active_users ? `${Math.round((100 * s.responses) / o.active_users)}%` : "-"}</td>
                            <td class="num">{s.invited}</td>
                            <td class="num">{s.invited ? `${s.answered_invited} (${Math.round((100 * s.answered_invited) / s.invited)}%)` : "-"}</td>
                            <td class="num">{s.granted}</td>
                        </tr>
                    ))}
                </tbody>
            </table>
        )}
    </>
)

const Page = ({ title, children }: { title: string; children?: Child }) => (
    <Layout title={`${title} · berta.co admin`} path="/admin" app>
        <main class="admin">{children}</main>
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
    const funnel = await getOnboardingFunnel()
    const users = await db
        .selectFrom("users")
        .select(["user_id", "email", "activated_at", "created_at", owned("devices").as("devices"), owned("contacts").as("contacts"), sql<string>`${owned("schedules")} + ${owned("group_schedules")}`.as("schedules")])
        .orderBy("created_at", "desc")
        .orderBy("user_id", "desc")
        .execute()
    return c.html(
        <Page title="Users">
            <h1>Admin</h1>
            <p class="muted small">Your IP address as the server sees it: {clientIp(c) ?? "unknown"}, country: {clientCountry(c) ?? "unknown"}</p>
            <Outcome c={c} />
            <SystemStats s={stats} />
            <OnboardingFunnel f={funnel} />
            <Surveys o={await surveyOverview()} />
            <FacebookAds status={metaStatus(c)} code={testCode(c)} />
            <h2>Active users</h2>
            <p>{status.active} active, {status.waiting} waiting.</p>
            <form method="post" action="/admin/max-users" class="admin-form">
                <label>
                    Max active users
                    <input type="number" name="max" value={String(status.max)} min="0" max={String(ADMIN_ACTIVE_USERS_MAX)} required />
                </label>
                <button type="submit">Save</button>
            </form>
            <p class="muted small">Waiting users are emailed an activation button once a day while spots are free; new accounts take a free spot at once. Lowering the number removes nobody.</p>
            <h2>Users ({users.length})</h2>
            <table>
                <thead>
                    <tr><th>#</th><th>Email</th><th>Status</th><th>Joined</th><th>Devices</th><th>Contacts</th><th>Schedules</th></tr>
                </thead>
                <tbody>
                    {users.map((u) => (
                        <tr>
                            <td>{u.user_id}</td>
                            <td><a href={`/admin/users/${u.user_id}`}>{u.email}</a></td>
                            <td>{u.activated_at ? "active" : "waiting"}</td>
                            <td>{day(u.created_at)}</td>
                            <td class="num">{u.devices}</td>
                            <td class="num">{u.contacts}</td>
                            <td class="num">{u.schedules}</td>
                        </tr>
                    ))}
                </tbody>
            </table>
        </Page>,
    )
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
            <p><a href="/admin">All users</a></p>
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
