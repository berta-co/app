// The onboarding questions, answered one at a time: each answer is saved, reported (PostHog, Discord) and counted the moment it is
// given, not as a survey response. The questions come from the newest onboarding survey of the user's language (src/onboarding.ts).
import { db, type SurveyAnswer, type SurveyQuestion } from "../db"
import { notifyDiscord } from "./discord"
import { SURVEY_ANSWER_MAX } from "./limits"
import { OnboardingStep, PAIR_SKIP_QUESTION, PAIR_SKIP_REASONS, recordStep } from "./onboarding"
import { readAnswers, said } from "./surveys"

type Survey = { survey_id: number; questions: SurveyQuestion[] }

/** The ids of the questions this user has answered. */
export const answeredQuestions = async (userId: number): Promise<string[]> =>
    (await db.selectFrom("onboarding_answers").select("question").where("user_id", "=", userId).execute()).map((r) => r.question)

export type Saved =
    | { result: "invalid" }
    | { result: "saved"; first: boolean; answer: SurveyAnswer; complete: boolean; newlyComplete: boolean }

/**
 * Saves the answer to one question of `survey`, read from the form fields of that question only. Answering again replaces it (the user
 * went back) and reports nothing; `first` is true when this is the first time. `complete`: every required question has an answer,
 * so the step is recorded (`Questionnaire`; `newlyComplete` the first time); each of the first three questions also records its own step (`FirstQuestion`…) for the funnel (job/meta.ts).
 */
export async function saveAnswer(userId: number, survey: Survey, questionId: string, form: Record<string, unknown>): Promise<Saved> {
    const index = survey.questions.findIndex((q) => q.id === questionId)
    const q = survey.questions[index]
    if (!q) return { result: "invalid" }
    const answer = readAnswers([q], form)?.[q.id]
    // An unanswered optional question is not an answer.
    if (!answer) return { result: "invalid" }
    const before = await db.selectFrom("onboarding_answers").select("user_id").where("user_id", "=", userId).where("question", "=", q.id).executeTakeFirst()
    await db
        .insertInto("onboarding_answers")
        .values({ user_id: userId, question: q.id, survey_id: survey.survey_id, answer })
        .onConflict((oc) => oc.columns(["user_id", "question"]).doUpdateSet({ answer, survey_id: survey.survey_id, at: new Date() }))
        .execute()
    const first = !before
    const early = [OnboardingStep.FirstQuestion, OnboardingStep.SecondQuestion, OnboardingStep.ThirdQuestion][index]
    if (early) await recordStep(userId, early)
    const done = new Set(await answeredQuestions(userId))
    const complete = survey.questions.every((x) => !x.required || done.has(x.id))
    const newlyComplete = complete && (await recordStep(userId, OnboardingStep.Questionnaire))
    if (first) alertAnswered(userId, q, answer)
    return { result: "saved", first, answer, complete, newlyComplete }
}

/** Tells the owner on Discord about one answer: their user id, never the email (the text is user-written: no mentions, src/discord.ts). */
function alertAnswered(userId: number, q: SurveyQuestion, answer: SurveyAnswer): void {
    notifyDiscord("onboarding", `User #${userId} answered **${q.text}**: ${said(q, answer)}`, `onboarding:${userId}:${q.id}`)
}

const REASON_TEXT: Record<(typeof PAIR_SKIP_REASONS)[number], string> = {
    no_phone: "my phone is not with me",
    not_sure: "not sure it is safe or what it does",
    later: "I just want to look around first",
    privacy: "I don't want to connect my WhatsApp",
    other: "something else",
}

/** Saves why the user skipped pairing (one of `PAIR_SKIP_REASONS`, with free text for `other`), reports it on Discord (their id, never the email) and records the step. Null when the reason is not valid. */
export async function savePairSkipReason(userId: number, reason: unknown, other: unknown): Promise<{ newly: boolean } | null> {
    if (typeof reason !== "string" || !(PAIR_SKIP_REASONS as readonly string[]).includes(reason)) return null
    const text = reason === "other" && typeof other === "string" && other.trim() ? other.trim().slice(0, SURVEY_ANSWER_MAX) : undefined
    const answer: SurveyAnswer = { options: [reason], ...(text ? { other: text } : {}) }
    await db
        .insertInto("onboarding_answers")
        .values({ user_id: userId, question: PAIR_SKIP_QUESTION, survey_id: 0, answer })
        .onConflict((oc) => oc.columns(["user_id", "question"]).doUpdateSet({ answer, at: new Date() }))
        .execute()
    const newly = await recordStep(userId, OnboardingStep.PairSkipReason)
    if (newly) notifyDiscord("onboarding", `User #${userId} skipped pairing: **${REASON_TEXT[reason as keyof typeof REASON_TEXT]}**${text ? `: ${text}` : ""}`, `onboarding:${userId}:${PAIR_SKIP_QUESTION}`)
    return { newly }
}
