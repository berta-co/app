import { expect, setDefaultTimeout, test } from "bun:test"
import { db } from "../db"
import { sendFeedback } from "./api"
import app from "./app"
import { resetDiscord, setDiscord } from "./discord"
import { cookieFor, makeUser, quietConsole } from "./test-util"

// What the expected failures here log is kept out of the test output.
quietConsole()

setDefaultTimeout(60_000)

const get = (path: string, cookie?: string) => app.request(path, { headers: cookie ? { cookie } : {} })
const post = (path: string, cookie?: string, form: Record<string, string> = {}) =>
    app.request(path, { method: "POST", headers: { ...(cookie ? { cookie } : {}), "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(form) })
const countOf = async (user_id: number) => (await db.selectFrom("feedback").select("feedback_id").where("user_id", "=", user_id).execute()).length

test("anonymous: public read-only list, login link, no forms, no emails", async () => {
    const a = await makeUser()
    await sendFeedback(a.user_id, { body: "public thought 42" })
    const res = await get("/en/feedback")
    expect(res.status).toBe(200)
    const html = await res.text()
    expect(html).toContain("public thought 42")
    expect(html).toContain("/login?next=/en/feedback")
    expect(html).not.toContain('name="body"')
    expect(html).not.toContain("example.invalid")
})

test("anonymous POSTs write nothing and redirect to login with next=/feedback", async () => {
    const a = await makeUser()
    const { feedback_id } = await sendFeedback(a.user_id, { body: "keep me" })
    for (const path of ["/en/feedback", `/en/feedback/${feedback_id}/vote`, `/en/feedback/${feedback_id}/delete`]) {
        const res = await post(path, undefined, { body: "x", vote: "1" })
        expect(res.status).toBe(302)
        expect(res.headers.get("location")).toBe("/login?next=%2Fen%2Ffeedback")
    }
    expect(await countOf(a.user_id)).toBe(1)
    expect(await db.selectFrom("feedback_votes").selectAll().where("feedback_id", "=", feedback_id).execute()).toEqual([])
})

test("login accepts next=/feedback and nothing else off-site", async () => {
    const ok = await get("/login?next=/feedback")
    expect(ok.headers.get("set-cookie")).toContain("login_next=%2Ffeedback")
    const bad = await get("/login?next=//evil.example")
    expect(bad.headers.get("set-cookie") ?? "").not.toContain("login_next")
})

test("logged in: form with slots left, post, vote, delete own only", async () => {
    const a = await makeUser()
    const b = await makeUser()
    const ca = cookieFor(a.user_id)
    const cb = cookieFor(b.user_id)
    let html = await (await get("/en/feedback", ca)).text()
    expect(html).toContain('name="body"')
    expect(html).toContain("10 of 10 left")
    const res = await post("/en/feedback", ca, { body: "from the web <script>alert(1)</script>" })
    expect(res.status).toBe(302)
    expect(res.headers.get("location")).toBe("/en/feedback")
    const row = await db.selectFrom("feedback").select("feedback_id").where("user_id", "=", a.user_id).executeTakeFirstOrThrow()
    html = await (await get("/en/feedback", cb)).text()
    expect(html).toContain("from the web &lt;script&gt;alert(1)&lt;/script&gt;")
    expect(html).not.toContain("<script>alert(1)")
    expect(html).not.toContain(`/en/feedback/${row.feedback_id}/delete`) // not b's item
    expect((await post(`/en/feedback/${row.feedback_id}/vote`, cb, { vote: "1" })).status).toBe(302)
    expect(await db.selectFrom("feedback_votes").selectAll().where("feedback_id", "=", row.feedback_id).execute()).toHaveLength(1)
    expect((await post(`/en/feedback/${row.feedback_id}/vote`, cb, { vote: "0" })).status).toBe(302)
    expect(await db.selectFrom("feedback_votes").selectAll().where("feedback_id", "=", row.feedback_id).execute()).toHaveLength(0)
    await post(`/en/feedback/${row.feedback_id}/delete`, cb)
    expect(await countOf(a.user_id)).toBe(1)
    html = await (await get("/en/feedback", ca)).text()
    expect(html).toContain(`/en/feedback/${row.feedback_id}/delete`)
    await post(`/en/feedback/${row.feedback_id}/delete`, ca)
    expect(await countOf(a.user_id)).toBe(0)
})

test("each feedback shows its type in the type's color, and the list filters by type", async () => {
    const a = await makeUser()
    const c = cookieFor(a.user_id)
    await post("/en/feedback", c, { body: "typed bug 77", type: "bug" })
    await post("/en/feedback", c, { body: "typed question 77", type: "question" })
    const all = await (await get("/en/feedback")).text()
    expect(all).toMatch(/<span class="badge ft-bug">Bug<\/span>/)
    expect(all).toMatch(/<span class="badge ft-question">Question<\/span>/)
    for (const type of ["bug", "feature", "question", "other"]) expect(all).toContain(`href="/en/feedback?type=${type}"`)
    expect(all).toContain('<a href="/en/feedback" aria-current="true">All</a>')
    const bugs = await (await get("/en/feedback?type=bug", c)).text()
    expect(bugs).toContain("typed bug 77")
    expect(bugs).not.toContain("typed question 77")
    expect(bugs).toContain('<a class="ft-bug" href="/en/feedback?type=bug" rel="nofollow" aria-current="true">Bug</a>')
    // An unknown filter shows everything.
    const unknown = await (await get("/en/feedback?type=constructor")).text()
    expect(unknown).toContain("typed bug 77")
    expect(unknown).toContain("typed question 77")
    expect(await (await get("/he/feedback")).text()).toContain('<span class="badge ft-bug">באג</span>')
})

test("the form asks for a type; voting and deleting keep the filter", async () => {
    const a = await makeUser()
    const c = cookieFor(a.user_id)
    const html = await (await get("/en/feedback", c)).text()
    expect(html).toContain('<select name="type" required=""')
    for (const type of ["bug", "feature", "question", "other"]) expect(html).toContain(`<option value="${type}">`)
    await post("/en/feedback", c, { body: "keep the filter", type: "feature" })
    const { feedback_id } = await db.selectFrom("feedback").select("feedback_id").where("user_id", "=", a.user_id).executeTakeFirstOrThrow()
    const filtered = await (await get("/en/feedback?type=feature", c)).text()
    expect(filtered).toContain(`action="/en/feedback/${feedback_id}/vote?type=feature"`)
    expect(filtered).toContain(`action="/en/feedback/${feedback_id}/delete?type=feature"`)
    for (const action of ["vote", "delete"]) {
        const res = await post(`/en/feedback/${feedback_id}/${action}?type=feature`, c, { vote: "1" })
        expect(res.headers.get("location")).toBe("/en/feedback?type=feature")
    }
    const bad = await post("/en/feedback", c, { body: "x", type: "praise" })
    expect(bad.headers.get("location")).toBe("/en/feedback?error=invalid")
})

test("11th post and a blank post redirect with an error shown on the page", async () => {
    const a = await makeUser()
    const c = cookieFor(a.user_id)
    for (let i = 0; i < 10; i++) await post("/en/feedback", c, { body: `f${i}` })
    const over = await post("/en/feedback", c, { body: "over" })
    expect(over.headers.get("location")).toBe("/en/feedback?error=limit")
    expect(await (await get("/en/feedback?error=limit", c)).text()).toContain("10 feedbacks")
    const blank = await post("/en/feedback", cookieFor((await makeUser()).user_id), { body: "  " })
    expect(blank.headers.get("location")).toBe("/en/feedback?error=invalid")
})

test("POST /feedback is covered by the same-origin check", async () => {
    const a = await makeUser()
    const res = await app.request("/en/feedback", { method: "POST", headers: { cookie: cookieFor(a.user_id), origin: "https://evil.example", "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ body: "csrf" }) })
    expect(res.status).toBe(403)
    expect(await countOf(a.user_id)).toBe(0)
})

const captureAlerts = () => {
    resetDiscord()
    const sent: string[] = []
    process.env.DISCORD_WEBHOOK_URL = "https://discord.test/hook"
    setDiscord((async (_u: string, init: RequestInit) => {
        sent.push(JSON.parse(String(init.body)).content)
        return new Response(null, { status: 204 })
    }) as unknown as typeof fetch)
    return sent
}
const settle = () => new Promise((r) => setTimeout(r, 30))

// A NUL byte makes Postgres reject the text: a genuine unexpected error in the web and API paths.
test("an unexpected error is a 500 and one Discord alert (web page and API)", async () => {
    const sent = captureAlerts()
    try {
        const c = cookieFor((await makeUser()).user_id)
        const web = await post("/en/feedback", c, { body: "bad \u0000 byte" })
        expect(web.status).toBe(500)
        const api = await app.request("/api/feedback", { method: "POST", headers: { cookie: c, "content-type": "application/json" }, body: JSON.stringify({ body: "bad \u0000 byte two" }) })
        expect(api.status).toBe(500)
        await settle()
        expect(sent.length).toBe(2)
        expect(sent.every((m) => m.startsWith("🚨"))).toBe(true)
        expect(sent.some((m) => m.includes("web:"))).toBe(true)
        expect(sent.some((m) => m.includes("api:"))).toBe(true)
    } finally {
        setDiscord(null)
    }
})

test("login accepts the language-prefixed feedback page too", async () => {
    const ok = await get("/login?next=/he/feedback")
    expect(ok.headers.get("set-cookie")).toContain("login_next=%2Fhe%2Ffeedback")
})
