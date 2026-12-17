// The in-memory OnboardingApi of the public preview page (/dummy-onboarding): the same screens as the real onboarding, nothing
// leaves the browser. It must stay free of the server's client (`./api`, `./stores`) and of any network call.
import type { SurveyQuestion } from "../../db"
import type { Lang } from "../i18n"
import { DUMMY_PAIR_MS } from "../limits"
import en from "../../surveys/onboarding-en.json"
import es from "../../surveys/onboarding-es.json"
import he from "../../surveys/onboarding-he.json"
import pt from "../../surveys/onboarding-pt.json"
import { askedQuestions } from "../asked-questions"
import { prefersCodePairing, type OnboardingApi } from "./onboarding-api"

const SURVEYS = { en, es, he, pt } as unknown as Record<Lang, { questions: SurveyQuestion[] }>
/** The code and QR text shown (neither pairs anything). */
export const DUMMY_CODE = "ABCD-EFGH"
export const DUMMY_QR = "https://berta.co/dummy-onboarding"
export const DUMMY_PHONE = "15550100199"

export type DummyOptions = {
    lang: Lang
    /** The first test message fails (`send_failed`), to preview the retry and Skip. */
    fail?: boolean
    /** How long until the pretend phone pairs; default `DUMMY_PAIR_MS`. */
    pairMs?: number
}

export function dummyOnboardingApi({ lang, fail = false, pairMs = DUMMY_PAIR_MS }: DummyOptions): OnboardingApi {
    let shownAt: number | null = null
    let failNext = fail
    const asked = () => askedQuestions(SURVEYS[lang].questions, !prefersCodePairing())
    return {
        state: async () => ({ step: "questionnaire", device_id: null, phone: null }),
        ensureDevice: async () => ({ device_id: 1 }),
        questions: async () => ({ survey_id: 1, questions: asked(), answered: [] }),
        // Done with the last question; nothing is saved.
        answer: async (question) => ({ done: question === asked().at(-1)?.id }),
        skipQuestionnaire: async () => {},
        async pairCode() {
            shownAt = Date.now()
            return { code: DUMMY_CODE, expires_in: 160 }
        },
        async pairingStatus() {
            shownAt ??= Date.now()
            return { status: Date.now() - shownAt >= pairMs ? "paired" : "waiting" }
        },
        openQrSocket(_deviceId, on) {
            const timers = [setTimeout(() => on({ type: "qr", qr: DUMMY_QR }), Math.min(400, pairMs / 4)), setTimeout(() => on({ type: "paired" }), pairMs)]
            return () => timers.forEach(clearTimeout)
        },
        skipPair: async () => {},
        answerSkipReason: async () => {},
        async sendTest() {
            await new Promise((r) => setTimeout(r, 600))
            if (failNext) {
                failNext = false
                return { error: "send_failed" }
            }
            return { ok: true }
        },
        skipTest: async () => {},
    }
}
