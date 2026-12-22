import { db } from "../db"
import { needsGreeting } from "./greetings"
import type { Lang } from "./i18n"
import { PAIR_SKIP_REASONS } from "./limits"

export { PAIR_SKIP_REASONS }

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
    /** The user skipped the pair step once (a button that is then gone), and the answer to why they did. */
    PairSkipped: 10,
    PairSkipReason: 11,
    /** The greeting step (src/greetings.ts), each recorded the first time: the funnel (job/meta.ts). `GreetingScheduled` also ends it. */
    GreetingOccasion: 12,
    GreetingTemplate: 13,
    GreetingContact: 14,
    GreetingScheduled: 15,
    /** The greeting went to a WhatsApp group (the funnel only). */
    GreetingGroup: 16,
    GreetingGoogle: 17,
    GreetingGroups: 18,
    /** The user left the greeting step for the dashboard; it ends the onboarding, without the test message. */
    GreetingSkipped: 19,
    /** The pair step, for the funnel only: a code or QR was asked for, shown, and a failure. */
    PairAsked: 20,
    PairShown: 21,
    PairFailed: 22,
    /** Continue on the trust screen, which comes before pairing. */
    PairContinued: 23,
} as const;

/** `skipreason`: the user skipped pairing and is asked why; then they are back at `pair`, which can no longer be skipped. */
export type OnboardingStepName = "pair" | "skipreason" | "questionnaire" | "greeting" | "test" | "done";

export const PAIR_SKIP_QUESTION = "pair_skip";

/** What the pair step reports, and the failures it may name (the keys of `dash.onboarding.pair.errors`, plus an expired code). */
export const PAIR_EVENTS = { continued: OnboardingStep.PairContinued, asked: OnboardingStep.PairAsked, shown: OnboardingStep.PairShown, failed: OnboardingStep.PairFailed } as const
export const PAIR_ERRORS = ["invalid", "rate", "busy", "full", "limit", "already_paired", "terms", "pairing_failed", "unavailable", "not_found", "duplicate", "timeout", "logged_out", "internal", "no_start", "expired"] as const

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
): Promise<{ step: OnboardingStepName; newlyPaired: boolean; newlyDone: boolean; pairSkipped: boolean }> {
    const done = new Set(
        (await db.selectFrom("onboarding_steps").select("step").where("user_id", "=", userId).execute()).map(
            (r) => r.step,
        ),
    );
    // Signin, then the questionnaire, then a paired device (asked again whenever there is none), then the test message.
    if (!done.has(OnboardingStep.Questionnaire) && !done.has(OnboardingStep.QuestionnaireSkipped))
        return { step: "questionnaire", newlyPaired: false, newlyDone: false, pairSkipped: false };
    const paired = await db
        .selectFrom("devices")
        .select("device_id")
        .where("user_id", "=", userId)
        .where("paired", "=", true)
        .limit(1)
        .executeTakeFirst();
    const pairSkipped = done.has(OnboardingStep.PairSkipped);
    // Skipped pairing: asked why, then back to pairing (it is a must: the onboarding is done only with a paired device).
    if (!paired) return { step: pairSkipped && !done.has(OnboardingStep.PairSkipReason) ? "skipreason" : "pair", newlyPaired: false, newlyDone: false, pairSkipped };
    const newlyPaired = await recordStep(userId, OnboardingStep.Paired);
    // Who wants greetings schedules one instead of the test message; nobody who finished is asked again.
    // Skipping the greeting goes straight to the dashboard, so it counts as past the test too.
    const greeted = done.has(OnboardingStep.GreetingScheduled) || done.has(OnboardingStep.GreetingSkipped);
    if (!greeted && !done.has(OnboardingStep.Done) && (await needsGreeting(userId))) return { step: "greeting", newlyPaired, newlyDone: false, pairSkipped };
    if (!greeted && !done.has(OnboardingStep.TestSent) && !done.has(OnboardingStep.TestSkipped))
        return { step: "test", newlyPaired, newlyDone: false, pairSkipped };
    const newlyDone = await recordStep(userId, OnboardingStep.Done);
    return { step: "done", newlyPaired, newlyDone, pairSkipped };
}

export async function currentStep(userId: number): Promise<OnboardingStepName> {
    return (await currentStepDetail(userId)).step;
}
