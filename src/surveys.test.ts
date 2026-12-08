// Surveys: the page in the survey's language, one answer per user, credits granted with the answer (once, within the cap), validation, and the admin's results.
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from "bun:test"
import { db, type SurveyQuestion } from "../db"
import app from "./app"
import { resetDiscord, setDiscord } from "./discord"
import { getBalance } from "./quota"
import { surveyDefinition, surveyOverview, surveyResults } from "./surveys"
import { cookieFor, makeUser } from "./test-util"

setDefaultTimeout(60_000)

const questions: SurveyQuestion[] = [
    { id: "why", type: "single", text: "Why?", required: true, options: [{ id: "a", text: "A" }, { id: "o", text: "Other", other: true }] },
    { id: "blockers", type: "multi", text: "Blockers", required: true, options: [{ id: "x", text: "X" }, { id: "y", text: "Y" }] },
    { id: "more", type: "text", text: "More?", required: false, options: [] },
]
const ids: number[] = []
const make = async (over: Partial<{ lang: "en" | "he" | "es" | "pt"; credits: number; open: boolean; max_responses: number | null }> = {}) => {
    const row = await db
        .insertInto("surveys")
        .values({ title: `T-${crypto.randomUUID()}`, lang: over.lang ?? "en", intro: "Intro", credits: over.credits ?? 10, open: over.open ?? true, max_responses: over.max_responses ?? null, questions })
        .returning("survey_id")
        .executeTakeFirstOrThrow()
    ids.push(row.survey_id)
    return row.survey_id
}
afterAll(async () => {
    if (ids.length) await db.deleteFrom("surveys").where("survey_id", "in", ids).execute()
})

const get = (path: string, user?: number) => app.request(path, { headers: user === undefined ? {} : { cookie: cookieFor(user) } })
const post = (path: string, form: [string, string][], user: number | null, headers: Record<string, string> = { "sec-fetch-site": "same-origin" }) =>
    app.request(path, { method: "POST", headers: { ...(user === null ? {} : { cookie: cookieFor(user) }), "content-type": "application/x-www-form-urlencoded", ...headers }, body: new URLSearchParams(form) })
const valid: [string, string][] = [["q_why", "o"], ["q_why_other", "my reason"], ["q_blockers", "x"], ["q_blockers", "y"], ["q_more", "hello"]]

test("the page is in the survey's language: another prefix redirects, he is right-to-left", async () => {
    const he = await make({ lang: "he" })
    const res = await get(`/en/survey/${he}`)
    expect(res.status).toBe(302)
    expect(res.headers.get("location")).toBe(`/he/survey/${he}`)
    const html = await (await get(`/he/survey/${he}`)).text()
    expect(html).toContain('dir="rtl"')
    expect((await get("/en/survey/999999999")).status).toBe(404)
    expect((await get("/en/survey/abc")).status).toBe(404)
})

test("anonymous: login button, no form, not indexed; anonymous POST writes nothing", async () => {
    const id = await make()
    const res = await get(`/en/survey/${id}`)
    const html = await res.text()
    expect(html).toContain(`/login?next=/en/survey/${id}`)
    expect(html).not.toContain('name="q_why"')
    expect(res.headers.get("x-robots-tag")).toBe("noindex")
    const p = await post(`/en/survey/${id}`, valid, null)
    expect(p.status).toBe(302)
    expect(p.headers.get("location")).toBe(`/login?next=${encodeURIComponent(`/en/survey/${id}`)}`)
    expect((await surveyResults(id))!.responses).toEqual([])
})

test("answering saves the answers and grants the credits once", async () => {
    const id = await make({ credits: 10 })
    const u = (await makeUser()).user_id
    const before = await getBalance(u)
    const form = await (await get(`/en/survey/${id}`, u)).text()
    expect(form).toContain('name="q_why"')
    expect(form).toContain("10 free credits")
    const res = await post(`/en/survey/${id}`, valid, u)
    expect(res.status).toBe(303)
    expect(await getBalance(u)).toBe(before + 10)
    const mine = (await surveyResults(id))!.responses
    expect(mine).toHaveLength(1)
    expect(mine[0]!.user_id).toBe(u)
    expect(mine[0]!.answers).toEqual({ why: { options: ["o"], other: "my reason" }, blockers: { options: ["x", "y"] }, more: { text: "hello" } })
    const pack = await db.selectFrom("credit_packs").select(["credits", "note"]).where("user_id", "=", u).where("source", "=", 2).executeTakeFirstOrThrow()
    expect(pack.credits).toBe(10)
    expect(pack.note).toContain("Survey")
    // Thanks page, then a second submit changes nothing.
    expect(await (await get(`/en/survey/${id}?done=1`, u)).text()).toContain("10 free credits were added")
    expect((await post(`/en/survey/${id}`, valid, u)).status).toBe(303)
    expect(await getBalance(u)).toBe(before + 10)
    expect((await surveyResults(id))!.responses).toHaveLength(1)
})

test("invalid answers are refused, keep what was typed and grant nothing", async () => {
    const id = await make()
    const u = (await makeUser()).user_id
    const before = await getBalance(u)
    const bad: [string, [string, string][]][] = [
        ["required missing", [["q_why", "a"]]],
        ["unknown option", [["q_why", "zzz"], ["q_blockers", "x"]]],
        ["two for a single", [["q_why", "a"], ["q_why", "o"], ["q_blockers", "x"]]],
        ["too long", [["q_why", "a"], ["q_blockers", "x"], ["q_more", "x".repeat(1001)]]],
    ]
    for (const [, form] of bad) {
        const res = await post(`/en/survey/${id}`, form, u)
        expect(res.status).toBe(400)
    }
    const kept = await (await post(`/en/survey/${id}`, [["q_why", "a"], ["q_more", "keep me"]], u)).text()
    expect(kept).toContain("keep me")
    expect(await getBalance(u)).toBe(before)
    expect((await surveyResults(id))!.responses).toEqual([])
})

test("closed, full and waitlisted", async () => {
    const closed = await make({ open: false })
    const a = (await makeUser()).user_id
    expect(await (await get(`/en/survey/${closed}`, a)).text()).toContain("closed")
    expect((await post(`/en/survey/${closed}`, valid, a)).status).toBe(303)
    expect((await surveyResults(closed))!.responses).toEqual([])

    const capped = await make({ max_responses: 1 })
    const b = (await makeUser()).user_id
    const c = (await makeUser()).user_id
    await post(`/en/survey/${capped}`, valid, b)
    const before = await getBalance(c)
    expect(await (await get(`/en/survey/${capped}`, c)).text()).toContain("all the answers")
    await post(`/en/survey/${capped}`, valid, c)
    expect(await getBalance(c)).toBe(before)
    expect((await surveyResults(capped))!.responses).toHaveLength(1)

    const open = await make()
    const w = (await makeUser({ active: false })).user_id
    const res = await get(`/en/survey/${open}`, w)
    expect(res.status).toBe(302)
    expect(res.headers.get("location")).toBe("/en/waitlist")
    await post(`/en/survey/${open}`, valid, w)
    expect((await surveyResults(open))!.responses).toEqual([])
    // Not left waiting: job/invite.test.ts expects no other waiting users.
    await db.updateTable("users").set({ activated_at: new Date() }).where("user_id", "=", w).execute()
})

test("concurrent answers by one user count once", async () => {
    const id = await make()
    const u = (await makeUser()).user_id
    const before = await getBalance(u)
    await Promise.all([1, 2, 3].map(() => post(`/en/survey/${id}`, valid, u)))
    expect(await getBalance(u)).toBe(before + 10)
})

test("a cross-origin POST is rejected", async () => {
    const id = await make()
    const u = (await makeUser()).user_id
    const res = await post(`/en/survey/${id}`, valid, u, { "sec-fetch-site": "cross-site" })
    expect(res.status).toBe(403)
})

test("the admin overview counts the answers; results say who answered what", async () => {
    const id = await make({ credits: 5 })
    const u = (await makeUser()).user_id
    await post(`/en/survey/${id}`, valid, u)
    const o = await surveyOverview()
    const row = o.surveys.find((s) => s.survey_id === id)!
    expect(row.responses).toBe(1)
    expect(row.granted).toBe(5)
    const r = (await surveyResults(id))!
    expect(r.tally[0]!.options.find((x) => x.option.id === "o")!.count).toBe(1)
    expect(r.tally[1]!.options.map((x) => x.count)).toEqual([1, 1])
    expect(r.responses[0]!.email).toContain("example.invalid")
})

test("a survey file is validated", () => {
    const base = { title: "T", lang: "en", questions: [{ id: "q", type: "single", text: "Q", options: [{ id: "a", text: "A" }, { id: "b", text: "B" }] }] }
    expect(surveyDefinition.safeParse(base).success).toBe(true)
    expect(surveyDefinition.safeParse({ ...base, lang: "fr" }).success).toBe(false)
    expect(surveyDefinition.safeParse({ ...base, questions: [{ id: "q", type: "single", text: "Q", options: [{ id: "a", text: "A" }] }] }).success).toBe(false)
    expect(surveyDefinition.safeParse({ ...base, questions: [{ id: "q", type: "text", text: "Q", options: [{ id: "a", text: "A" }] }] }).success).toBe(false)
    expect(surveyDefinition.safeParse({ ...base, questions: [base.questions[0], base.questions[0]] }).success).toBe(false)
})

test("the admin pages list the surveys and show each response with its user", async () => {
    const id = await make({ credits: 5 })
    const u = (await makeUser()).user_id
    await post(`/en/survey/${id}`, valid, u)
    const admin = (await makeUser()).user_id
    const email = (await db.selectFrom("users").select("email").where("user_id", "=", admin).executeTakeFirstOrThrow()).email
    const before = process.env.ADMIN_EMAIL
    process.env.ADMIN_EMAIL = email
    try {
        expect(await (await get("/admin", admin)).text()).toContain(`/admin/surveys/${id}`)
        const html = await (await get(`/admin/surveys/${id}`, admin)).text()
        expect(html).toContain(`#${u}`)
        expect(html).toContain("my reason")
        expect((await get(`/admin/surveys/${id}`, u)).status).toBe(404)
        expect((await get("/admin/surveys/abc", admin)).status).toBe(404)
    } finally {
        if (before === undefined) delete process.env.ADMIN_EMAIL
        else process.env.ADMIN_EMAIL = before
    }
})

test("a Discord alert says who answered what, without the email and without mentions", async () => {
    const id = await make()
    const u = (await makeUser()).user_id
    const email = (await db.selectFrom("users").select("email").where("user_id", "=", u).executeTakeFirstOrThrow()).email
    const saved = process.env.DISCORD_WEBHOOK_URL
    process.env.DISCORD_WEBHOOK_URL = "https://discord.test/api/webhooks/1/abc"
    const calls: { content: string; allowed_mentions: unknown }[] = []
    resetDiscord()
    setDiscord((async (_url: string, init: RequestInit) => (calls.push(JSON.parse(String(init.body))), new Response(null, { status: 204 }))) as unknown as typeof fetch)
    try {
        await post(`/en/survey/${id}`, [...valid.slice(0, 4), ["q_more", "@everyone hi"]], u)
        await post(`/en/survey/${id}`, valid, u) // a second submit alerts nothing
        await Bun.sleep(50)
        expect(calls).toHaveLength(1)
        expect(calls[0]!.content).toContain(`answered by user #${u}`)
        expect(calls[0]!.content).toContain("Other: my reason")
        expect(calls[0]!.content).toContain("X; Y")
        expect(calls[0]!.content).not.toContain(email)
        expect(calls[0]!.allowed_mentions).toEqual({ parse: [] })
    } finally {
        setDiscord(null)
        if (saved === undefined) delete process.env.DISCORD_WEBHOOK_URL
        else process.env.DISCORD_WEBHOOK_URL = saved
    }
})
