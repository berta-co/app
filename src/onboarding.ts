import { db } from "../db"
import type { Lang } from "./i18n"

/** App-level enum, append-only (stored as smallint in onboarding_steps). `Paired` is a marker for the funnel only: the gate reads devices.paired. */
export const OnboardingStep = {
    Questionnaire: 1,
    QuestionnaireSkipped: 2,
    TestSent: 3,
    TestSkipped: 4,
    Done: 5,
    Paired: 6,
    /** The questionnaire's first three questions were answered, for the funnel only: `Questionnaire` is the last one. */
    FirstQuestion: 7,
    SecondQuestion: 8,
    ThirdQuestion: 9,
} as const;

export type OnboardingStepName = "pair" | "questionnaire" | "test" | "done";

/** The onboarding questionnaire of a language: the newest survey flagged `onboarding` (made with `bun scripts/survey.ts surveys/onboarding-<lang>.json`); none = the step is skipped. */
export const onboardingSurvey = (lang: Lang) =>
    db.selectFrom("surveys").selectAll().where("onboarding", "=", true).where("lang", "=", lang).orderBy("survey_id", "desc").limit(1).executeTakeFirst()

/** Records a step once. True when a row was inserted. */
export async function recordStep(userId: number, step: number): Promise<boolean> {
    const r = await db
        .insertInto("onboarding_steps")
        .values({ user_id: userId, step })
        .onConflict((oc) => oc.doNothing())
        .executeTakeFirst();
    return Number(r.numInsertedOrUpdatedRows ?? 0) > 0;
}

/** The step the user is at, plus whether this call recorded `Paired` / `Done` for the first time. */
export async function currentStepDetail(
    userId: number,
): Promise<{ step: OnboardingStepName; newlyPaired: boolean; newlyDone: boolean }> {
    const done = new Set(
        (await db.selectFrom("onboarding_steps").select("step").where("user_id", "=", userId).execute()).map(
            (r) => r.step,
        ),
    );
    // Signin, then the questionnaire, then a paired device (asked again whenever there is none), then the test message.
    if (!done.has(OnboardingStep.Questionnaire) && !done.has(OnboardingStep.QuestionnaireSkipped))
        return { step: "questionnaire", newlyPaired: false, newlyDone: false };
    const paired = await db
        .selectFrom("devices")
        .select("device_id")
        .where("user_id", "=", userId)
        .where("paired", "=", true)
        .limit(1)
        .executeTakeFirst();
    if (!paired) return { step: "pair", newlyPaired: false, newlyDone: false };
    const newlyPaired = await recordStep(userId, OnboardingStep.Paired);
    if (!done.has(OnboardingStep.TestSent) && !done.has(OnboardingStep.TestSkipped))
        return { step: "test", newlyPaired, newlyDone: false };
    const newlyDone = await recordStep(userId, OnboardingStep.Done);
    return { step: "done", newlyPaired, newlyDone };
}

export async function currentStep(userId: number): Promise<OnboardingStepName> {
    return (await currentStepDetail(userId)).step;
}
