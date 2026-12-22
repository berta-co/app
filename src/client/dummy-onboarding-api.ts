// The in-memory OnboardingApi of the public preview page (/dummy-onboarding): the same screens as the real onboarding, nothing
// leaves the browser. It must stay free of the server's client (`./api`, `./stores`) and of any network call.
import type { SurveyQuestion } from "../../db"
import type { Lang } from "../i18n"
import { BASE, DUMMY_PAIR_MS, FREE_CREDITS } from "../limits"
import en from "../../surveys/onboarding-en.json"
import es from "../../surveys/onboarding-es.json"
import he from "../../surveys/onboarding-he.json"
import pt from "../../surveys/onboarding-pt.json"
import { askedQuestions } from "../asked-questions"
import { GREETING_WANTS, greetingWhen, localTime, suggestOccasion } from "../greeting-options"
import { prefersCodePairing, type GreetingData, type OnboardingApi } from "./onboarding-api"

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

/** Made-up WhatsApp groups. */
const GROUPS = ["Family", "Old friends", "Neighbours", "Work team", "School parents"]
/** Made-up contacts, as if imported from Google. */
const IMPORTED = [["Dana Levi", "Dana", "15550100111"], ["Sam Carter", "Sam", "15550100122"], ["Mia Lopez", "Mia", "15550100133"]] as const

export function dummyOnboardingApi({ lang, fail = false, pairMs = DUMMY_PAIR_MS }: DummyOptions): OnboardingApi & { wantsGreeting(): boolean } {
    let want: string[] = []
    const choices: Pick<GreetingData, "occasion" | "design"> = { occasion: null, design: null }
    const contacts: GreetingData["contacts"] = []
    const add = (name: string, first_name: string, phone: string) => {
        const contact_id = contacts.length + 1
        contacts.push({ contact_id, name, first_name, phone })
        return { contact_id }
    }
    const groups: GreetingData["groups"] = []
    const imported: number[] = []
    const now = () => localTime(Intl.DateTimeFormat().resolvedOptions().timeZone)
    let shownAt: number | null = null
    let failNext = fail
    const asked = () => askedQuestions(SURVEYS[lang].questions, !prefersCodePairing())
    return {
        state: async () => ({ step: "questionnaire", device_id: null, phone: null }),
        ensureDevice: async () => ({ device_id: 1 }),
        questions: async () => ({ survey_id: 1, questions: asked(), answered: [] }),
        // Done with the last question; nothing is saved.
        answer: async (question, form) => {
            if (question === "want") want = [form.q_want ?? []].flat()
            return { done: question === asked().at(-1)?.id }
        },
        wantsGreeting: () => want.some((w) => GREETING_WANTS.includes(w)),
        // Opened straight on this step (?step=greeting): as if both were asked for.
        greeting: async () => ({ ...choices, suggested: suggestOccasion(want.length ? want : ["holidays", "birthdays"], now()), contacts: [...contacts], groups: [...groups], imported: [...imported], credits: FREE_CREDITS, groupRoom: BASE.groups - groups.length, footer: true }),
        fetchGroups: async () => ({ groups: GROUPS.map((name) => ({ name, group_id: groups.find((g) => g.name === name)?.group_id ?? null, token: name })) }),
        addGroups: async (names) => ({ group_ids: names.map((name) => groups.find((g) => g.name === name)?.group_id ?? groups.push({ group_id: groups.length + 1, name })) }),
        chooseOccasion: async (occasion) => void Object.assign(choices, { occasion, design: null }),
        chooseDesign: async (design) => void (choices.design = design),
        importGoogle: async () => {
            for (const [name, first, phone] of IMPORTED) if (!contacts.some((c) => c.phone === phone)) imported.push(add(name, first, phone).contact_id)
        },
        addContact: async ({ first_name, last_name, phone }) => add(`${first_name} ${last_name}`.trim(), first_name, phone.replace(/\D/g, "")),
        scheduleGreeting: async (input) => ({ dtstart: greetingWhen(choices.occasion ?? "christmas", input, now())!.dtstart, count: (input.group_ids ?? input.contact_ids)?.length ?? 1 }),
        skipQuestionnaire: async () => {},
        reportPair: () => {},
        skipGreeting: async () => {},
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
