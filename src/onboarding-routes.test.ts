import { afterAll, expect, setDefaultTimeout, test } from "bun:test"
import { config } from "../config"
import { db } from "../db"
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
const savedSurveys = { ...config.onboardingSurveys }
afterAll(async () => {
    Object.assign(config.onboardingSurveys, savedSurveys)
    if (surveyIds.length) await db.deleteFrom("surveys").where("survey_id", "in", surveyIds).execute()
})
const questions = [
    { id: "want", type: "multi" as const, text: "Q", required: true, options: [{ id: "a", text: "A" }, { id: "other", text: "O", other: true }] },
    { id: "audience", type: "multi" as const, text: "F", required: true, options: [{ id: "x", text: "X" }, { id: "y", text: "Y" }] },
]
/** A survey row for English onboarding, configured for this test. */
async function makeSurvey(open = true) {
    const row = await db.insertInto("surveys").values({ title: "t", lang: "en", credits: 0, open, questions }).returning("survey_id").executeTakeFirstOrThrow()
    surveyIds.push(row.survey_id)
    config.onboardingSurveys.en = row.survey_id
    return row.survey_id
}
const send = (method: "GET" | "POST", user_id: number, body?: unknown) =>
    app.request("/dash/onboarding/questionnaire", { method, headers: { "content-type": "application/json", origin: "http://localhost", cookie: cookieFor(user_id), "accept-language": "en" }, body: body === undefined ? undefined : JSON.stringify(body) })
const responses = async (user_id: number) => await db.selectFrom("survey_responses").selectAll().where("user_id", "=", user_id).execute()

const call = (method: "GET" | "POST", path: string, user_id: number) =>
    app.request(`/dash/onboarding${path}`, { method, headers: { "content-type": "application/json", origin: "http://localhost", cookie: cookieFor(user_id) }, body: method === "POST" ? "{}" : undefined })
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
    expect(await (await call("GET", "", u.user_id)).json()).toEqual({ step: "questionnaire", device_id: null, phone: null })
    await call("POST", "/questionnaire/skip", u.user_id)
    expect(await (await call("GET", "", u.user_id)).json()).toEqual({ step: "pair", device_id: null, phone: null })
    const { device_id } = await pair(u.user_id)
    expect(await (await call("GET", "", u.user_id)).json()).toEqual({ step: "test", device_id, phone: "972501234567" })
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

test("questionnaire GET skips when unconfigured, closed or answered", async () => {
    const u = await makeUser()
    config.onboardingSurveys.en = null
    expect(await (await send("GET", u.user_id)).json()).toEqual({ skip: true })
    expect(await rows(u.user_id, OnboardingStep.QuestionnaireSkipped)).toBe(1)

    await makeSurvey(false)
    const c = await makeUser()
    expect(await (await send("GET", c.user_id)).json()).toEqual({ skip: true })
    expect(await rows(c.user_id, OnboardingStep.QuestionnaireSkipped)).toBe(1)

    await makeSurvey()
    const a = await makeUser()
    expect((await send("POST", a.user_id, { q_want: ["a"], q_audience: ["x"] })).status).toBe(200)
    expect(await (await send("GET", a.user_id)).json()).toEqual({ skip: true })
    expect(await rows(a.user_id, OnboardingStep.QuestionnaireSkipped)).toBe(0)
    expect(await rows(a.user_id, OnboardingStep.Questionnaire)).toBe(1)
})

test("questionnaire POST: invalid answers are 400 and write nothing", async () => {
    await makeSurvey()
    const u = await makeUser()
    const res = await send("POST", u.user_id, { q_want: ["zzz"], q_audience: ["x"] })
    expect(res.status).toBe(400)
    expect(await responses(u.user_id)).toHaveLength(0)
    expect(await rows(u.user_id, OnboardingStep.Questionnaire)).toBe(0)
})

test("questionnaire POST saves once, with no credits, and records the step", async () => {
    await makeSurvey()
    const u = await makeUser()
    const res = await send("POST", u.user_id, { q_want: ["a", "other"], q_want_other: "pets", q_audience: ["y"] })
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ step: expect.any(String) })
    const again = await send("POST", u.user_id, { q_want: ["a"], q_audience: ["x"] })
    expect([200, 409]).toContain(again.status)
    const saved = await responses(u.user_id)
    expect(saved).toHaveLength(1)
    expect(saved[0]!.credits).toBe(0)
    expect(saved[0]!.answers).toEqual({ want: { options: ["a", "other"], other: "pets" }, audience: { options: ["y"] } })
    expect(await rows(u.user_id, OnboardingStep.Questionnaire)).toBe(1)
    expect(pushes.some(([id, st]) => id === u.user_id && JSON.stringify(st).includes("onboarding"))).toBe(true)
})

test("questionnaire POST: an empty required multiple-choice question is 400 and writes nothing", async () => {
    await makeSurvey()
    const u = await makeUser()
    for (const body of [{ q_want: [], q_audience: ["x"] }, { q_want: ["a"] }, { q_want: ["a"], q_audience: [] }, { q_want: ["a", "a"], q_audience: ["x"] }]) {
        expect((await send("POST", u.user_id, body)).status).toBe(400)
    }
    expect(await responses(u.user_id)).toHaveLength(0)
    expect(await rows(u.user_id, OnboardingStep.Questionnaire)).toBe(0)
})

test("the shipped onboarding surveys are three required multiple-choice questions: want, audience and device", async () => {
    for (const lang of ["en", "he", "es", "pt"]) {
        const s = (await Bun.file(new URL(`../surveys/onboarding-${lang}.json`, import.meta.url)).json()) as { questions: { id: string; type: string; required: boolean; options: { id: string; other?: boolean }[] }[] }
        expect(s.questions.map((q) => [q.id, q.type, q.required])).toEqual([["want", "multi", true], ["audience", "multi", true], ["device", "multi", true]])
        expect(s.questions.slice(0, 2).every((q) => q.options.some((o) => o.other))).toBe(true)
        expect(s.questions[2]!.options.map((o) => o.id)).toEqual(["phone", "computer"])
    }
})

test("questionnaire/progress records the first question once and leaves the step at the questionnaire", async () => {
    const u = await makeUser()
    for (let i = 0; i < 2; i++) expect((await call("POST", "/questionnaire/progress", u.user_id)).status).toBe(200)
    const rows = await db.selectFrom("onboarding_steps").select("step").where("user_id", "=", u.user_id).execute()
    expect(rows.map((r) => r.step)).toEqual([OnboardingStep.FirstQuestion])
    expect(await (await call("GET", "", u.user_id)).json()).toMatchObject({ step: "questionnaire" })
})
