// What the onboarding screens (components/Onboarding.tsx) need from the server, as an interface: the dashboard passes the real one
// (Hono RPC and the pairing WebSocket), the public dummy page an in-memory one. Plus the pure rules the screens follow.
import type { SurveyQuestion } from "../../db"
import { ApiError, dashApi, unwrap } from "./api"
import { env } from "./env"

/** The step to show (sign-in is behind the user already; "done" never reaches the component: the dashboard shows instead). */
export type OnboardingState = { step: "pair" | "skipreason" | "questionnaire" | "test"; device_id: number | null; phone: string | null; /** Pairing was skipped once: no Skip button, and a note on why pairing is a must. */ pair_skipped?: boolean }

export type QrMessage = { type: "qr"; qr: string } | { type: "paired" } | { type: "error"; code: string }
export type PairingStatus = { status: "paired" | "waiting" | "failed" | "none"; error?: string }

export interface OnboardingApi {
    state(): Promise<OnboardingState>
    /** The user's first device, created unpaired when they have none. */
    ensureDevice(): Promise<{ device_id: number }>
    /** Call only on the questionnaire step: `{ skip: true }` records it as skipped. `answered`: the questions already answered (a reload resumes). */
    questions(): Promise<{ survey_id: number; questions: SurveyQuestion[]; answered: string[] } | { skip: true }>
    /** One question's answer as survey form fields (`q_<id>`, `q_<id>_other`), saved at once; `done` when every required question has one. Throws an ApiError (404: no survey to answer, 400: invalid). */
    answer(question: string, form: Record<string, string | string[]>): Promise<{ done: boolean }>
    skipQuestionnaire(): Promise<void>
    /** Throws an ApiError with the pairing error code. */
    pairCode(deviceId: number, phone: string): Promise<{ code: string; expires_in: number }>
    pairingStatus(deviceId: number): Promise<PairingStatus>
    /** Streams QR codes until the phone scans one; returns the function that closes it. A socket that closes before saying anything reports `no_start`. */
    openQrSocket(deviceId: number, on: (msg: QrMessage) => void): () => void
    /** Skips pairing (once): the next step asks why. */
    skipPair(): Promise<void>
    /** Why pairing was skipped (`PAIR_SKIP_REASONS`, free text with `other`); pairing comes back after it. */
    answerSkipReason(reason: string, other?: string): Promise<void>
    sendTest(): Promise<{ ok: true } | { error: string }>
    skipTest(): Promise<void>
}

/** What the onboarding and each of its screens get from the host. */
export type OnboardingProps = { api: OnboardingApi; state: OnboardingState; onAdvance: () => void }

/** The error code of a failed call: the server's, else `unavailable` (no answer). */
export const errorCode = (e: unknown): string => (e instanceof ApiError ? e.code : "unavailable")

export const realOnboardingApi: OnboardingApi = {
    state: async () => (await unwrap(await dashApi.onboarding.$get())) as OnboardingState,
    ensureDevice: async () => unwrap(await dashApi.onboarding.device.$post()),
    // The route reads the query itself, so its RPC type has no `query`.
    questions: async () => unwrap(await dashApi.onboarding.questionnaire.$get({ query: prefersCodePairing() ? {} : { computer: "1" } } as object)),
    answer: async (question, form) => {
        const r = await unwrap(await dashApi.onboarding.questionnaire.answer.$post({ json: { ...form, question, computer: !prefersCodePairing() } }))
        return { done: r.done }
    },
    skipQuestionnaire: async () => void (await unwrap(await dashApi.onboarding.questionnaire.skip.$post())),
    // The route reads its body itself, so its RPC type has no `json`.
    pairCode: async (deviceId, phone) => unwrap(await dashApi.devices[":id"]["pair-code"].$post({ param: { id: String(deviceId) }, json: { phone } } as { param: { id: string } })),
    pairingStatus: async (deviceId) => unwrap(await dashApi.devices[":id"].pairing.$get({ param: { id: String(deviceId) } })),
    openQrSocket(deviceId, on) {
        // The same socket as the Pairing dialog (components/Pairing.tsx).
        const ws = new WebSocket(`${env().wsUrl}?device_id=${encodeURIComponent(deviceId)}`)
        let heard = false
        ws.onmessage = (ev) => {
            heard = true
            on(JSON.parse(ev.data) as QrMessage)
        }
        // Failed handshake (not logged in, already paired, too many pairings...) or a dropped connection.
        ws.onclose = () => void (heard || on({ type: "error", code: "no_start" }))
        return () => {
            ws.onclose = null
            ws.onmessage = null
            ws.close()
        }
    },
    skipPair: async () => void (await unwrap(await dashApi.onboarding.pair.skip.$post())),
    answerSkipReason: async (reason, other) => void (await unwrap(await dashApi.onboarding.pair.reason.$post({ json: { reason, other } }))),
    async sendTest() {
        try {
            await unwrap(await dashApi.onboarding.test.$post())
            return { ok: true }
        } catch (e) {
            return { error: errorCode(e) }
        }
    },
    skipTest: async () => void (await unwrap(await dashApi.onboarding.test.skip.$post())),
}

export type PairMode = "code" | "qr"

/** Phones (a coarse pointer and a small screen, held either way): they pair by link code, since they cannot scan their own screen. */
export const PHONE_QUERY = "(pointer: coarse) and (max-width: 900px), (pointer: coarse) and (max-height: 500px)"
let forcedMode: PairMode | null = null
/** The preview page forces the default (`?mobile=1`, `?desktop=1`); the dashboard never does. */
export const setPairingDefault = (mode: PairMode | null): void => void (forcedMode = mode)
export const prefersCodePairing = (): boolean => (forcedMode ? forcedMode === "code" : matchMedia(PHONE_QUERY).matches)

/** The user's toggle, else the device's default. */
export const pairMode = (prefersCode: boolean, choice: PairMode | null): PairMode => choice ?? (prefersCode ? "code" : "qr")

/** Whether the questionnaire says pairing is easier on a computer: someone on a phone ticked a computer among their devices
 *  (the `device` question of surveys/onboarding-<lang>.json). */
export const computerTip = (question: string, chosen: string[], onPhone: boolean): boolean => onPhone && question === "device" && chosen.includes("computer")

/** The test errors the server records as a failed send (src/dash-data.ts `sendDeviceTest`), the only ones after which it allows Skip. */
const RECORDED_FAILURES = new Set(["send_failed", "not_found"])
/**
 * Whether the test step may be skipped after this result: only after a send the server recorded as failed. Not after waiting for
 * the cooldown (`too_soon`), a logged-out device (`device_not_paired`: back to pairing) or no answer at all (`unavailable`).
 */
export const testAfterFailure = (result: { ok: true } | { error: string } | null): boolean => !!result && "error" in result && RECORDED_FAILURES.has(result.error)

/** A link code as WhatsApp shows it: groups of four. */
export const codeGroups = (code: string): string[] => code.replace(/[^0-9A-Za-z]/g, "").match(/.{1,4}/g) ?? []
