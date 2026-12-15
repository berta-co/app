import { expect, test } from "bun:test"
import { db } from "../db"
import { currentStep, currentStepDetail, OnboardingStep, recordStep } from "./onboarding"
import { makeUser } from "./test-util"

const addDevice = (userId: number, paired = true) =>
    db
        .insertInto("devices")
        .values({ user_id: userId, name: "Phone", phone_number: "+972501234567", paired, paired_at: new Date() })
        .returning("device_id")
        .executeTakeFirstOrThrow();

const rows = async (userId: number) =>
    (await db.selectFrom("onboarding_steps").select("step").where("user_id", "=", userId).execute())
        .map((r) => r.step)
        .sort((a, b) => a - b);

test("currentStep: a new user is at the questionnaire, before any device", async () => {
    const u = await makeUser();
    expect(await currentStep(u.user_id)).toBe("questionnaire");
    expect(await rows(u.user_id)).toEqual([]);
    await addDevice(u.user_id);
    expect(await currentStep(u.user_id)).toBe("questionnaire");
});

test("currentStep: after the questionnaire, no paired device means pair", async () => {
    for (const q of [OnboardingStep.Questionnaire, OnboardingStep.QuestionnaireSkipped]) {
        const u = await makeUser();
        await recordStep(u.user_id, q);
        expect(await currentStepDetail(u.user_id)).toEqual({ step: "pair", newlyPaired: false, newlyDone: false, pairSkipped: false });
        await addDevice(u.user_id, false);
        expect(await currentStep(u.user_id)).toBe("pair");
    }
});

test("currentStep: questionnaire and a paired device move to test, a test row to done with one Done row", async () => {
    const t0 = await makeUser();
    await recordStep(t0.user_id, OnboardingStep.Questionnaire);
    await addDevice(t0.user_id);
    expect(await currentStep(t0.user_id)).toBe("test");
    for (const t of [OnboardingStep.TestSent, OnboardingStep.TestSkipped]) {
        const u = await makeUser();
        await addDevice(u.user_id);
        await recordStep(u.user_id, OnboardingStep.QuestionnaireSkipped);
        await recordStep(u.user_id, t);
        const first = await currentStepDetail(u.user_id);
        expect(first).toEqual({ step: "done", newlyPaired: true, newlyDone: true, pairSkipped: false });
        const second = await currentStepDetail(u.user_id);
        expect(second).toEqual({ step: "done", newlyPaired: false, newlyDone: false, pairSkipped: false });
        expect((await rows(u.user_id)).filter((s) => s === OnboardingStep.Done)).toHaveLength(1);
    }
});

test("currentStep: records Paired once when a paired device is first seen after the questionnaire, and never twice", async () => {
    const u = await makeUser();
    await recordStep(u.user_id, OnboardingStep.Questionnaire);
    await addDevice(u.user_id);
    const a = await currentStepDetail(u.user_id);
    expect(a).toEqual({ step: "test", newlyPaired: true, newlyDone: false, pairSkipped: false });
    const b = await currentStepDetail(u.user_id);
    expect(b.newlyPaired).toBe(false);
    expect(await rows(u.user_id)).toEqual([OnboardingStep.Questionnaire, OnboardingStep.Paired]);
});

test("currentStep: a Done user whose device is logged out is at pair, and back at done after re-pairing, with no new rows", async () => {
    const u = await makeUser();
    const d = await addDevice(u.user_id);
    await recordStep(u.user_id, OnboardingStep.QuestionnaireSkipped);
    await recordStep(u.user_id, OnboardingStep.TestSkipped);
    expect(await currentStep(u.user_id)).toBe("done");
    const before = await rows(u.user_id);
    await db.updateTable("devices").set({ paired: false }).where("device_id", "=", d.device_id).execute();
    expect(await currentStep(u.user_id)).toBe("pair");
    await db.updateTable("devices").set({ paired: true }).where("device_id", "=", d.device_id).execute();
    expect(await currentStep(u.user_id)).toBe("done");
    expect(await rows(u.user_id)).toEqual(before);
});

test("recordStep: second call returns false and leaves one row", async () => {
    const u = await makeUser();
    expect(await recordStep(u.user_id, OnboardingStep.TestSent)).toBe(true);
    expect(await recordStep(u.user_id, OnboardingStep.TestSent)).toBe(false);
    expect(await rows(u.user_id)).toEqual([OnboardingStep.TestSent]);
});

test("currentStep: skipping pairing asks why, then pairing returns; only a paired device finishes the onboarding", async () => {
    const u = await makeUser();
    await recordStep(u.user_id, OnboardingStep.Questionnaire);
    expect((await currentStepDetail(u.user_id)).step).toBe("pair");
    await recordStep(u.user_id, OnboardingStep.PairSkipped);
    expect(await currentStepDetail(u.user_id)).toMatchObject({ step: "skipreason", pairSkipped: true });
    await recordStep(u.user_id, OnboardingStep.PairSkipReason);
    expect(await currentStepDetail(u.user_id)).toMatchObject({ step: "pair", pairSkipped: true });
    await addDevice(u.user_id);
    expect((await currentStepDetail(u.user_id)).step).toBe("test");
});
