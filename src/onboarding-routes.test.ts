import { afterAll, expect, setDefaultTimeout, test } from "bun:test"
import { db } from "../db"
import { resetDiscord, setDiscord } from "./discord"
import app from "./app"
import { OnboardingStep } from "./onboarding"
import { setPushSpy } from "./push"
import { cookieFor, makeUser, quietConsole } from "./test-util"
import { setWorkerUrl } from "./worker-client"

quietConsole()
setDefaultTimeout(60_000)

const pushes: [number, unknown][] = []
setPushSpy((user_id, stores) => void pushes.push([user_id, stores]))
afterAll(() => setPushSpy(null))

const surveyIds: number[] = []
afterAll(async () => {
    if (surveyIds.length) await db.deleteFrom("surveys").where("survey_id", "in", surveyIds).execute()
})
const questions = [
    { id: "want", type: "multi" as const, text: "Q", required: true, options: [{ id: "a", text: "A" }, { id: "other", text: "O", other: true }] },
    { id: "audience", type: "multi" as const, text: "F", required: true, options: [{ id: "x", text: "X" }, { id: "y", text: "Y" }] },
]
/** A survey row for English onboarding, configured for this test. */
async function makeSurvey(open = true) {
    const row = await db.insertInto("surveys").values({ title: "t", lang: "en", credits: 0, open, questions, onboarding: true }).returning("survey_id").executeTakeFirstOrThrow()
    surveyIds.push(row.survey_id)
    return row.survey_id
}
const send = (method: "GET" | "POST", user_id: number, body?: unknown) =>
    app.request("/dash/onboarding/questionnaire", { method, headers: { "content-type": "application/json", origin: "http://localhost", cookie: cookieFor(user_id), "accept-language": "en" }, body: body === undefined ? undefined : JSON.stringify(body) })
const saved = async (user_id: number) => await db.selectFrom("onboarding_answers").selectAll().where("user_id", "=", user_id).orderBy("at").execute()
const answer = (user_id: number, body: unknown) => app.request("/dash/onboarding/questionnaire/answer", { method: "POST", headers: { "content-type": "application/json", origin: "http://localhost", cookie: cookieFor(user_id), "accept-language": "en" }, body: JSON.stringify(body) })

const call = (method: "GET" | "POST", path: string, user_id: number, body: unknown = {}) =>
    app.request(`/dash/onboarding${path}`, { method, headers: { "content-type": "application/json", origin: "http://localhost", cookie: cookieFor(user_id) }, body: method === "POST" ? JSON.stringify(body) : undefined })
const rows = async (user_id: number, step: number) => (await db.selectFrom("onboarding_steps").select("step").where("user_id", "=", user_id).where("step", "=", step).execute()).length
const pair = (user_id: number) => db.insertInto("devices").values({ user_id, name: "P", phone_number: "972501234567", paired: true }).returning("device_id").executeTakeFirstOrThrow()

async function withWorker(f: (reply: { status: number; error?: string }) => Promise<void>) {
    const reply: { status: number; error?: string } = { status: 200 }
    const server = Bun.serve({ port: 0, fetch: () => Response.json(reply.error ? { error: reply.error } : { ok: true }, { status: reply.status }) })
    setWorkerUrl(`http://localhost:${server.port}`)
    try {
        await f(reply)
    } finally {
        setWorkerUrl()
        server.stop(true)
    }
}

test("GET: questionnaire for a new user, pair after it, test once a device is paired", async () => {
    const u = await makeUser()
    expect(await (await call("GET", "", u.user_id)).json()).toEqual({ step: "questionnaire", device_id: null, phone: null, pair_skipped: false })
    await call("POST", "/questionnaire/skip", u.user_id)
    expect(await (await call("GET", "", u.user_id)).json()).toEqual({ step: "pair", device_id: null, phone: null, pair_skipped: false })
    const { device_id } = await pair(u.user_id)
    expect(await (await call("GET", "", u.user_id)).json()).toEqual({ step: "test", device_id, phone: "972501234567", pair_skipped: false })
})

test("POST /device twice returns the same device", async () => {
    const u = await makeUser()
    const a = await call("POST", "/device", u.user_id)
    const b = await call("POST", "/device", u.user_id)
    expect(a.status).toBe(200)
    const ja = (await a.json()) as { device_id: number }
    expect(await b.json()).toEqual({ device_id: ja.device_id })
    expect(await db.selectFrom("devices").select("device_id").where("user_id", "=", u.user_id).execute()).toHaveLength(1)
    expect(pushes.some(([id, s]) => id === u.user_id && JSON.stringify(s).includes("onboarding"))).toBe(true)
})

test("questionnaire/skip twice is 200 with one row", async () => {
    const u = await makeUser()
    await pair(u.user_id)
    for (let i = 0; i < 2; i++) {
        const res = await call("POST", "/questionnaire/skip", u.user_id)
        expect(res.status).toBe(200)
    }
    expect(await rows(u.user_id, OnboardingStep.QuestionnaireSkipped)).toBe(1)
    expect((await (await call("GET", "", u.user_id)).json()) as { step: string }).toMatchObject({ step: "test" })
})

test("test failure then skip; skip before a failure is 409", () =>
    withWorker(async (reply) => {
        const u = await makeUser()
        await pair(u.user_id)
        const early = await call("POST", "/test/skip", u.user_id)
        expect([early.status, await early.json()]).toEqual([409, { error: "not_failed" }])
        Object.assign(reply, { status: 502, error: "send_timeout" })
        const failed = await call("POST", "/test", u.user_id)
        expect([failed.status, await failed.json()]).toEqual([502, { error: "send_failed" }])
        const skip = await call("POST", "/test/skip", u.user_id)
        expect(skip.status).toBe(200)
        expect(await rows(u.user_id, OnboardingStep.TestSkipped)).toBe(1)
    }))

test("test success records TestSent once", () =>
    withWorker(async () => {
        const u = await makeUser()
        await pair(u.user_id)
        const a = await call("POST", "/test", u.user_id)
        expect(a.status).toBe(200)
        expect(await rows(u.user_id, OnboardingStep.TestSent)).toBe(1)
        expect((await call("POST", "/test", u.user_id)).status).toBe(200)
        expect(await rows(u.user_id, OnboardingStep.TestSent)).toBe(1)
    }))

test("test without a paired device is 409", async () => {
    const u = await makeUser()
    const res = await call("POST", "/test", u.user_id)
    expect([res.status, await res.json()]).toEqual([409, { error: "device_not_paired" }])
})

test("waitlisted or terms-less users get the existing 403", async () => {
    const w = await makeUser({ active: false })
    const t = await makeUser({ acceptTerms: false })
    expect((await call("GET", "", w.user_id)).status).toBe(403)
    expect((await call("GET", "", t.user_id)).status).toBe(403)
})

test("parallel POST /device calls create one device", async () => {
    const u = await makeUser()
    const res = await Promise.all([call("POST", "/device", u.user_id), call("POST", "/device", u.user_id), call("POST", "/device", u.user_id)])
    const ids = await Promise.all(res.map(async (r) => ((await r.json()) as { device_id: number }).device_id))
    expect(res.map((r) => r.status)).toEqual([200, 200, 200])
    expect(new Set(ids).size).toBe(1)
    expect(await db.selectFrom("devices").select("device_id").where("user_id", "=", u.user_id).execute()).toHaveLength(1)
})

test("a too_soon test failure does not enable test/skip", () =>
    withWorker(async (reply) => {
        const u = await makeUser()
        await pair(u.user_id)
        Object.assign(reply, { status: 429, error: "too_soon" })
        expect((await call("POST", "/test", u.user_id)).status).toBe(429)
        expect((await call("POST", "/test/skip", u.user_id)).status).toBe(409)
    }))

test("questionnaire GET returns the language survey's questions", async () => {
    const survey_id = await makeSurvey()
    const u = await makeUser()
    const body = (await (await send("GET", u.user_id)).json()) as { survey_id: number; questions: unknown[] }
    expect(body.survey_id).toBe(survey_id)
    expect(body.questions).toEqual(questions)
})

test("questionnaire GET skips when unconfigured or closed, and lists the questions already answered", async () => {
    const u = await makeUser()
    await db.deleteFrom("surveys").where("onboarding", "=", true).where("lang", "=", "en").execute()
    expect(await (await send("GET", u.user_id)).json()).toEqual({ skip: true })
    expect(await rows(u.user_id, OnboardingStep.QuestionnaireSkipped)).toBe(1)

    await makeSurvey(false)
    const c = await makeUser()
    expect(await (await send("GET", c.user_id)).json()).toEqual({ skip: true })
    expect(await rows(c.user_id, OnboardingStep.QuestionnaireSkipped)).toBe(1)

    await makeSurvey()
    const a = await makeUser()
    expect((await answer(a.user_id, { question: "want", q_want: ["a"] })).status).toBe(200)
    expect(await (await send("GET", a.user_id)).json()).toMatchObject({ answered: ["want"] })
})

test("each answer is saved on its own: the step ends with the last required question, the first one marks the funnel", async () => {
    await makeSurvey()
    const u = await makeUser()
    const first = await answer(u.user_id, { question: "want", q_want: ["a", "other"], q_want_other: "pets" })
    expect(await first.json()).toEqual({ done: false })
    expect(await rows(u.user_id, OnboardingStep.FirstQuestion)).toBe(1)
    expect(await rows(u.user_id, OnboardingStep.Questionnaire)).toBe(0)
    expect(await (await call("GET", "", u.user_id)).json()).toMatchObject({ step: "questionnaire" })
    const last = await answer(u.user_id, { question: "audience", q_audience: ["y"] })
    expect(await last.json()).toMatchObject({ done: true })
    expect(await rows(u.user_id, OnboardingStep.Questionnaire)).toBe(1)
    expect((await saved(u.user_id)).map((r) => [r.question, r.answer])).toEqual([["want", { options: ["a", "other"], other: "pets" }], ["audience", { options: ["y"] }]])
    // Answering again replaces the answer.
    await answer(u.user_id, { question: "audience", q_audience: ["x"] })
    expect((await saved(u.user_id)).find((r) => r.question === "audience")!.answer).toEqual({ options: ["x"] })
    expect(await rows(u.user_id, OnboardingStep.Questionnaire)).toBe(1)
    expect(pushes.some(([id, st]) => id === u.user_id && JSON.stringify(st).includes("onboarding"))).toBe(true)
})

test("each first answer posts its own Discord message (user id, question, answer; never the email), a changed answer none", async () => {
    await makeSurvey()
    const u = await makeUser()
    const posts: string[] = []
    resetDiscord()
    setDiscord((async (_url: unknown, init?: RequestInit) => (posts.push(JSON.parse(String(init?.body)).content), new Response("{}"))) as unknown as typeof fetch)
    process.env.DISCORD_WEBHOOK_URL = "https://discord.test/hook"
    try {
        await answer(u.user_id, { question: "want", q_want: ["a"] })
        await answer(u.user_id, { question: "audience", q_audience: ["y"] })
        await answer(u.user_id, { question: "audience", q_audience: ["x"] })
        await Bun.sleep(20)
    } finally {
        setDiscord(null)
        delete process.env.DISCORD_WEBHOOK_URL
    }
    expect(posts).toEqual([`🧭 User #${u.user_id} answered **Q**: A`, `🧭 User #${u.user_id} answered **F**: Y`])
})

test("an invalid answer is 400 and writes nothing", async () => {
    await makeSurvey()
    const u = await makeUser()
    for (const body of [{ question: "want", q_want: ["zzz"] }, { question: "want", q_want: [] }, { question: "want", q_want: ["a", "a"] }, { question: "nope", q_x: ["a"] }, { q_want: ["a"] }]) {
        expect((await answer(u.user_id, body)).status).toBe(400)
    }
    expect(await saved(u.user_id)).toHaveLength(0)
    expect(await rows(u.user_id, OnboardingStep.FirstQuestion)).toBe(0)
})

test("the shipped onboarding surveys are three required questions: want and audience (multiple choice), device (single choice)", async () => {
    for (const lang of ["en", "he", "es", "pt"]) {
        const s = (await Bun.file(new URL(`../surveys/onboarding-${lang}.json`, import.meta.url)).json()) as { questions: { id: string; type: string; required: boolean; options: { id: string; other?: boolean }[] }[] }
        expect(s.questions.map((q) => [q.id, q.type, q.required])).toEqual([["want", "multi", true], ["audience", "multi", true], ["device", "single", true]])
        expect(s.questions.slice(0, 2).every((q) => q.options.some((o) => o.other))).toBe(true)
        expect(s.questions[2]!.options.map((o) => o.id)).toEqual(["phone", "computer"])
    }
})


test("pair step: Skip works once, then the reason is asked, then pairing returns without Skip; a device is still required", async () => {
    const u = await makeUser()
    await call("POST", "/questionnaire/skip", u.user_id)
    expect((await call("POST", "/pair/reason", u.user_id, { reason: "later" })).status).toBe(409) // not asked yet
    expect((await call("POST", "/pair/skip", u.user_id)).status).toBe(200)
    expect((await call("POST", "/pair/skip", u.user_id)).status).toBe(409)
    expect(await (await call("GET", "", u.user_id)).json()).toMatchObject({ step: "skipreason", pair_skipped: true })
    expect((await call("POST", "/pair/reason", u.user_id, { reason: "nonsense" })).status).toBe(400)
    expect((await call("POST", "/pair/reason", u.user_id, { reason: "other", other: "just curious" })).status).toBe(200)
    expect(await (await call("GET", "", u.user_id)).json()).toMatchObject({ step: "pair", pair_skipped: true })
    expect((await call("POST", "/pair/skip", u.user_id)).status).toBe(409)
})

test("on a computer the device question is neither asked nor needed; on a phone it is", async () => {
    await db.insertInto("surveys").values({ title: "t", lang: "en", credits: 0, open: true, onboarding: true, questions: [...questions, { id: "device", type: "single" as const, text: "D", required: true, options: [{ id: "phone", text: "P" }, { id: "computer", text: "C" }] }] }).returning("survey_id").executeTakeFirstOrThrow().then((r) => surveyIds.push(r.survey_id))
    const ids = async (user_id: number, query: string) => ((await (await call("GET", `/questionnaire${query}`, user_id)).json()) as { questions: { id: string }[] }).questions.map((q) => q.id)
    const computer = await makeUser()
    const phone = await makeUser()
    expect(await ids(phone.user_id, "")).toEqual(["want", "audience", "device"])
    expect(await ids(computer.user_id, "?computer=1")).toEqual(["want", "audience"])

    await answer(computer.user_id, { question: "want", q_want: ["a"], computer: true })
    expect(await (await answer(computer.user_id, { question: "audience", q_audience: ["x"], computer: true })).json()).toEqual({ done: true, step: "pair" })

    await answer(phone.user_id, { question: "want", q_want: ["a"] })
    expect(await (await answer(phone.user_id, { question: "audience", q_audience: ["x"] })).json()).toEqual({ done: false })
})
