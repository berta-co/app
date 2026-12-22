// The survey invitation emails: who is due, in which language, once, and the opt-out.
import { afterAll, afterEach, expect, setDefaultTimeout, test } from "bun:test"
import { db, type SurveyQuestion } from "../db"
import type { EmailInput, SendResult } from "../src/email"
import { REMINDER_TRIES } from "../src/limits"
import { makeUser, quietConsole } from "../src/test-util"
import { sendSurveyInvites } from "./surveys"

quietConsole()
setDefaultTimeout(60_000)

const DAY = 86_400_000
const ago = (days: number) => new Date(Date.now() - days * DAY)
const questions: SurveyQuestion[] = [{ id: "q", type: "text", text: "Why?", required: false, options: [] }]

const surveys: number[] = []
const makeSurvey = async (o: { lang?: "en" | "he" | "es"; audience?: "never_paired" | null; open?: boolean; days?: number; max_responses?: number | null } = {}) => {
    const row = await db
        .insertInto("surveys")
        .values({ title: `Survey ${crypto.randomUUID()}`, lang: o.lang ?? "en", credits: 10, questions, open: o.open ?? true, invite_audience: o.audience === undefined ? "never_paired" : o.audience, invite_delay_days: o.days ?? 3, max_responses: o.max_responses ?? null })
        .returning(["survey_id", "title"])
        .executeTakeFirstOrThrow()
    surveys.push(row.survey_id)
    return row
}
// A test's surveys stop inviting when it is over, so the next test's users only meet its own.
const waiting: number[] = []
afterEach(async () => {
    // A waiting user left behind would be invited by job/invite.test.ts.
    if (waiting.length) await db.updateTable("users").set({ activated_at: new Date() }).where("user_id", "in", waiting.splice(0)).execute()
    if (surveys.length) await db.updateTable("surveys").set({ open: false }).where("survey_id", "in", surveys).execute()
})
afterAll(async () => {
    if (surveys.length) await db.deleteFrom("surveys").where("survey_id", "in", surveys).execute()
})

/** The job sends in batches: a one-email function is run on each email of the batch (a throw is that email's failure). */
const many = (send: (e: EmailInput) => Promise<{ id: string } | void>) => (emails: EmailInput[]) =>
    Promise.all(
        emails.map(async (e): Promise<SendResult> => {
            try {
                return { id: (await send(e))?.id ?? "re_test" }
            } catch (err) {
                return { error: err instanceof Error ? err.message : String(err) }
            }
        }),
    )

/** A user activated `activated` days ago. */
async function makeAt(o: { activated?: number; lang?: "en" | "he" | "es"; paired?: boolean; optedOut?: boolean } = {}) {
    const { user_id } = await makeUser()
    const { email } = await db
        .updateTable("users")
        .set({ activated_at: ago(o.activated ?? 4), lang: o.lang ?? "en", email_opt_out_at: o.optedOut ? new Date() : null })
        .where("user_id", "=", user_id)
        .returning("email")
        .executeTakeFirstOrThrow()
    if (o.paired) await db.insertInto("devices").values({ user_id, name: "d", paired: true, paired_at: new Date() }).execute()
    return { user_id, email }
}

/** Runs the job; the emails it sent to this user. */
async function run(u: { email: string }, send?: (e: EmailInput) => Promise<{ id: string } | void>) {
    const sent: EmailInput[] = []
    await sendSurveyInvites(new Date(), { sendMany: many(send ?? (async (e) => (sent.push(e), { id: `re_${sent.length}` }))), pauseMs: 0 })
    return sent.filter((e) => e.to === u.email)
}

test("three days after activation, a user who never paired gets the invitation, once, with the opt-out", async () => {
    const s = await makeSurvey()
    const u = await makeAt()
    const [e, ...rest] = await run(u)
    expect(rest).toEqual([])
    expect(e!.subject).toContain("10 free credits")
    expect(e!.text).toContain(s.title)
    expect(e!.text).toContain(`https://berta.co/en/survey/${s.survey_id}?utm_source=email&utm_medium=survey&utm_campaign=survey-${s.survey_id}`)
    expect(e!.headers!["List-Unsubscribe"]).toContain("/unsubscribe/")
    expect(e!.headers!["List-Unsubscribe-Post"]).toBe("List-Unsubscribe=One-Click")
    expect(e!.html).toContain("unsubscribe")
    const row = await db.selectFrom("survey_invites").selectAll().where("survey_id", "=", s.survey_id).where("user_id", "=", u.user_id).executeTakeFirstOrThrow()
    expect(row.sent_at).not.toBeNull()
    expect(row.email_id).toMatch(/^re_/)
    expect(await run(u)).toEqual([])
})

test("only the survey's language, only never-paired, only active and opted-in users", async () => {
    await makeSurvey({ lang: "he" })
    const he = await makeAt({ lang: "he" })
    const en = await makeAt({ lang: "en" })
    const paired = await makeAt({ lang: "he", paired: true })
    const out = await makeAt({ lang: "he", optedOut: true })
    const waitingUser = await makeAt({ lang: "he" })
    await db.updateTable("users").set({ activated_at: null }).where("user_id", "=", waitingUser.user_id).execute()
    waiting.push(waitingUser.user_id)
    const sent = await run(he)
    expect(sent).toHaveLength(1)
    expect(sent[0]!.html).toContain('dir="rtl"')
    for (const u of [en, paired, out, waitingUser]) expect(await run(u)).toEqual([])
})

test("nothing before the delay or long after the window; not for a survey without an audience or a closed one", async () => {
    const s = await makeSurvey({ days: 3 })
    const early = await makeAt({ activated: 2.9 })
    const late = await makeAt({ activated: 3 + 14 + 1 })
    for (const u of [early, late]) expect(await run(u)).toEqual([])
    await db.updateTable("surveys").set({ invite_audience: null }).where("survey_id", "=", s.survey_id).execute()
    const a = await makeAt()
    expect(await run(a)).toEqual([])
    await db.updateTable("surveys").set({ invite_audience: "never_paired", open: false }).where("survey_id", "=", s.survey_id).execute()
    expect(await run(a)).toEqual([])
})

test("no invitation to someone who already answered, or once the cap is reached", async () => {
    const s = await makeSurvey({ max_responses: 1 })
    const answered = await makeAt()
    await db.insertInto("survey_responses").values({ survey_id: s.survey_id, user_id: answered.user_id, answers: {}, credits: 0 }).execute()
    const other = await makeAt()
    expect(await run(answered)).toEqual([])
    expect(await run(other)).toEqual([])
})

test("one survey invitation per user in the gap, the oldest survey first", async () => {
    const first = await makeSurvey()
    const second = await makeSurvey()
    const u = await makeAt()
    const sent = await run(u)
    expect(sent).toHaveLength(1)
    expect(sent[0]!.text).toContain(`/survey/${first.survey_id}?`)
    expect(await run(u)).toEqual([])
    expect(second.survey_id).toBeGreaterThan(first.survey_id)
})

test("a failed send is retried later, up to the tries, and then given up", async () => {
    const s = await makeSurvey()
    const u = await makeAt()
    const fail = async () => {
        throw new Error("boom")
    }
    await run(u, fail)
    const row = () => db.selectFrom("survey_invites").selectAll().where("survey_id", "=", s.survey_id).where("user_id", "=", u.user_id).executeTakeFirstOrThrow()
    expect((await row()).sent_at).toBeNull()
    // Too soon to retry (the claim has not expired).
    expect(await run(u)).toEqual([])
    for (let i = 1; i < REMINDER_TRIES; i++) {
        await db.updateTable("survey_invites").set({ claimed_at: ago(1) }).where("survey_id", "=", s.survey_id).where("user_id", "=", u.user_id).execute()
        await run(u, fail)
    }
    expect((await row()).tries).toBe(REMINDER_TRIES)
    await db.updateTable("survey_invites").set({ claimed_at: ago(1) }).where("survey_id", "=", s.survey_id).where("user_id", "=", u.user_id).execute()
    expect(await run(u)).toEqual([])
})

test("no invitation to an address that bounced lately", async () => {
    const s = await makeSurvey()
    const u = await makeAt()
    const sent: string[] = []
    await sendSurveyInvites(new Date(), { sendMany: many(async (e) => void sent.push(e.to)), pauseMs: 0, bounced: async () => new Set([u.email.toLowerCase()]) })
    expect(sent).not.toContain(u.email)
    expect(await db.selectFrom("survey_invites").select("user_id").where("survey_id", "=", s.survey_id).where("user_id", "=", u.user_id).execute()).toEqual([])
})
