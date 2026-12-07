// Surveys: questions stored in the database (db.sql `surveys`), answered once per user on /<lang>/survey/<id>. The answer and its gift
// credits are written in one transaction. Created by scripts/survey.ts; the admin panel shows the results (src/admin.tsx).
import { z } from "zod"
import { db, SURVEY_AUDIENCES, type SurveyAnswer, type SurveyQuestion } from "../db"
import { notifyDiscord } from "./discord"
import { afterGift, recordGift } from "./credits"
import { LANGS } from "./i18n/langs"
import { SURVEY_ANSWER_MAX } from "./limits"

const text = z.string().trim().min(1).max(SURVEY_ANSWER_MAX)
const id = z.string().regex(/^[a-z0-9_]{1,32}$/)
const unique = (ids: string[]) => new Set(ids).size === ids.length

/** What a survey file (scripts/survey.ts) contains. Ids are the stable names answers refer to. */
export const surveyDefinition = z.object({
    title: text,
    lang: z.enum(LANGS),
    intro: text.optional(),
    credits: z.number().int().min(0).max(1000).default(0),
    max_responses: z.number().int().positive().optional(),
    /** Who job/surveys.ts emails an invitation, and how many days after activation; none = nobody. */
    invite: z.object({ audience: z.enum(SURVEY_AUDIENCES), after_days: z.number().int().min(0).max(60).default(3) }).optional(),
    questions: z
        .array(
            z.object({
                id,
                type: z.enum(["single", "multi", "text"]),
                text,
                required: z.boolean().default(false),
                options: z.array(z.object({ id, text, other: z.boolean().optional() })).default([]),
            }).refine((q) => (q.type === "text" ? q.options.length === 0 : q.options.length >= 2) && unique(q.options.map((o) => o.id)), "options"),
        )
        .min(1)
        .max(20)
        .refine((qs) => unique(qs.map((q) => q.id)), "question ids"),
})

export type SurveyRow = Awaited<ReturnType<typeof getSurvey>>

export const getSurvey = (surveyId: number) => db.selectFrom("surveys").selectAll().where("survey_id", "=", surveyId).executeTakeFirst()

/** Why a user cannot answer now, or null when they can. */
export type Unavailable = "closed" | "full" | "answered"

export async function unavailable(survey: NonNullable<SurveyRow>, userId: number): Promise<Unavailable | null> {
    const mine = await db.selectFrom("survey_responses").select("user_id").where("survey_id", "=", survey.survey_id).where("user_id", "=", userId).executeTakeFirst()
    if (mine) return "answered"
    if (!survey.open) return "closed"
    if (survey.max_responses !== null && (await countResponses(survey.survey_id)) >= survey.max_responses) return "full"
    return null
}

const countResponses = async (surveyId: number) => Number((await db.selectFrom("survey_responses").select(db.fn.countAll().as("n")).where("survey_id", "=", surveyId).executeTakeFirstOrThrow()).n)

/** Form field names: the answer to a question is `q_<id>` (an option id, several for multiple choice, or the text) and an "other" text is `q_<id>_other`. */
export const field = (q: SurveyQuestion) => `q_${q.id}`
export const otherField = (q: SurveyQuestion) => `q_${q.id}_other`

const asList = (v: unknown): string[] => (Array.isArray(v) ? v : v === undefined ? [] : [v]).filter((x): x is string => typeof x === "string")

/** The answers in a submitted form, checked against the questions; null when something is missing or unknown. */
export function readAnswers(questions: SurveyQuestion[], form: Record<string, unknown>): Record<string, SurveyAnswer> | null {
    const answers: Record<string, SurveyAnswer> = {}
    for (const q of questions) {
        const given = asList(form[field(q)])
        if (q.type === "text") {
            const value = (given[0] ?? "").trim()
            if (value.length > SURVEY_ANSWER_MAX) return null
            if (!value && q.required) return null
            if (value) answers[q.id] = { text: value }
            continue
        }
        const picked = q.options.filter((o) => given.includes(o.id)).map((o) => o.id)
        if (given.some((g) => !q.options.some((o) => o.id === g)) || new Set(given).size !== given.length) return null
        if (q.type === "single" && picked.length > 1) return null
        if (picked.length === 0) {
            if (q.required) return null
            continue
        }
        const answer: SurveyAnswer = { options: picked }
        if (q.options.some((o) => o.other && picked.includes(o.id))) {
            const other = asList(form[otherField(q)])[0]?.trim() ?? ""
            if (other.length > SURVEY_ANSWER_MAX) return null
            if (other) answer.other = other
        }
        answers[q.id] = answer
    }
    return answers
}

/** Tells the owner on Discord that someone answered (their user id, never the email; the answers are user text, so no mentions: src/discord.ts). */
async function alertAnswered(survey: NonNullable<SurveyRow>, userId: number): Promise<void> {
    try {
        const mine = await db.selectFrom("survey_responses").select("answers").where("survey_id", "=", survey.survey_id).where("user_id", "=", userId).executeTakeFirst()
        const { n } = await db.selectFrom("survey_responses").select(db.fn.countAll<string>().as("n")).where("survey_id", "=", survey.survey_id).executeTakeFirstOrThrow()
        const lines = survey.questions.map((q) => `**${q.text}**: ${said(q, mine?.answers[q.id])}`)
        notifyDiscord("survey", `Survey #${survey.survey_id} "${survey.title}" answered by user #${userId} (${n} so far)\n${lines.join("\n")}`, `survey:${survey.survey_id}:${userId}`)
    } catch {
        // An alert never fails the answer.
    }
}

/** What an answer said, as text. */
export function said(q: SurveyQuestion, a: SurveyAnswer | undefined): string {
    if (!a) return "-"
    if (a.text !== undefined) return a.text
    return (a.options ?? [])
        .map((id) => {
            const o = q.options.find((x) => x.id === id)
            return `${o?.text ?? id}${o?.other && a.other ? `: ${a.other}` : ""}`
        })
        .join("; ")
}

export type Submitted = "done" | "invalid" | Unavailable

/** Saves the user's answers and grants the survey's credits in one transaction: the survey row is locked, so a cap holds and a double click answers once. */
export async function submitSurvey(userId: number, surveyId: number, form: Record<string, unknown>): Promise<Submitted> {
    const result = await db.transaction().execute(async (trx): Promise<Submitted> => {
        const survey = await trx.selectFrom("surveys").selectAll().where("survey_id", "=", surveyId).forUpdate().executeTakeFirst()
        if (!survey) return "closed"
        if (!survey.open) return "closed"
        const answers = readAnswers(survey.questions, form)
        if (!answers) return "invalid"
        const mine = await trx.selectFrom("survey_responses").select("user_id").where("survey_id", "=", surveyId).where("user_id", "=", userId).executeTakeFirst()
        if (mine) return "answered"
        if (survey.max_responses !== null) {
            const { n } = await trx.selectFrom("survey_responses").select(trx.fn.countAll().as("n")).where("survey_id", "=", surveyId).executeTakeFirstOrThrow()
            if (Number(n) >= survey.max_responses) return "full"
        }
        await trx.insertInto("survey_responses").values({ survey_id: surveyId, user_id: userId, answers, credits: survey.credits }).execute()
        if (survey.credits > 0) await recordGift(trx, userId, survey.credits, `Survey: ${survey.title}`)
        return "done"
    })
    if (result === "done") {
        const survey = await getSurvey(surveyId)
        if (survey && survey.credits > 0) await afterGift(userId)
        if (survey) await alertAnswered(survey, userId)
    }
    return result
}

/** The admin's overview: every survey with how many answered (and of how many active users) and the credits given. */
export async function surveyOverview() {
    const surveys = await db
        .selectFrom("surveys as s")
        .leftJoin("survey_responses as r", "r.survey_id", "s.survey_id")
        .select(["s.survey_id", "s.title", "s.lang", "s.open", "s.credits", "s.max_responses", "s.created_at"])
        .select((eb) => [eb.fn.count<string>("r.user_id").as("responses"), eb.fn.coalesce(eb.fn.sum<string>("r.credits"), eb.val("0")).as("granted")])
        .groupBy("s.survey_id")
        .orderBy("s.survey_id", "desc")
        .execute()
    const { n } = await db.selectFrom("users").select((eb) => eb.fn.countAll<string>().as("n")).where("activated_at", "is not", null).executeTakeFirstOrThrow()
    // Invitation emails sent, and how many of the invited then answered.
    const invites = await db
        .selectFrom("survey_invites as i")
        .leftJoin("survey_responses as r", (j) => j.onRef("r.survey_id", "=", "i.survey_id").onRef("r.user_id", "=", "i.user_id"))
        .select(["i.survey_id", (eb) => eb.fn.count<string>("i.user_id").as("invited"), (eb) => eb.fn.count<string>("r.user_id").as("answered")])
        .where("i.sent_at", "is not", null)
        .groupBy("i.survey_id")
        .execute()
    const byId = new Map(invites.map((i) => [i.survey_id, { invited: Number(i.invited), answered_invited: Number(i.answered) }]))
    return { active_users: Number(n), surveys: surveys.map((s) => ({ ...s, responses: Number(s.responses), granted: Number(s.granted), invited: byId.get(s.survey_id)?.invited ?? 0, answered_invited: byId.get(s.survey_id)?.answered_invited ?? 0 })) }
}

/** One survey's results: how often each option was picked, and every response with who gave it. */
export async function surveyResults(surveyId: number) {
    const survey = await getSurvey(surveyId)
    if (!survey) return undefined
    const responses = await db
        .selectFrom("survey_responses as r")
        .innerJoin("users as u", "u.user_id", "r.user_id")
        .select(["r.user_id", "u.email", "r.answers", "r.credits", "r.created_at"])
        .where("r.survey_id", "=", surveyId)
        .orderBy("r.created_at", "desc")
        .execute()
    const tally = survey.questions.map((q) => ({
        question: q,
        answered: responses.filter((r) => r.answers[q.id]).length,
        options: q.options.map((o) => ({ option: o, count: responses.filter((r) => r.answers[q.id]?.options?.includes(o.id)).length })),
    }))
    return { survey, responses, tally }
}
