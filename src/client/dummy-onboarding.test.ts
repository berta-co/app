// The preview page's in-memory API (src/client/dummy-onboarding-api.ts): walks the flow, touches no server.
import { expect, test } from "bun:test"
import { DUMMY_PAIR_MS } from "../limits"
import { dummyOnboardingApi } from "./dummy-onboarding-api"
import { prefersCodePairing, setPairingDefault } from "./onboarding-api"

test("the in-memory API touches no server", async () => {
    const src = await Bun.file(new URL("./dummy-onboarding-api.ts", import.meta.url)).text()
    expect(src).not.toMatch(/from\s+["'](hono\/client|\.\/api|\.\/stores)["']/)
    expect(src).not.toMatch(/\bfetch\(|WebSocket/)
})

test("the in-memory API walks pair, questionnaire and test, and fails the first test once with fail", async () => {
    const api = dummyOnboardingApi({ lang: "en", fail: true, pairMs: 20 })
    expect(DUMMY_PAIR_MS).toBeGreaterThan(0)
    const { device_id } = await api.ensureDevice()
    const code = await api.pairCode(device_id, "+972501234567")
    expect(code.code).toMatch(/^[A-Z0-9]{4}-[A-Z0-9]{4}$/)
    expect((await api.pairingStatus(device_id)).status).toBe("waiting")
    await Bun.sleep(40)
    expect((await api.pairingStatus(device_id)).status).toBe("paired")
    const q = await api.questions()
    expect("questions" in q && q.questions.map((x) => [x.id, x.type])).toEqual([["want", "multi"], ["audience", "multi"], ["device", "single"], ["whatsapp", "single"]])
    expect(await api.answer("want", { q_want: ["birthdays"] })).toEqual({ done: false })
    expect(await api.answer("whatsapp", { q_whatsapp: "both" })).toEqual({ done: true })
    expect(await api.sendTest()).toEqual({ error: "send_failed" })
    expect(await api.sendTest()).toEqual({ ok: true })
    await api.skipTest()
    const seen: string[] = []
    api.openQrSocket(device_id, (m) => seen.push(m.type))
    await Bun.sleep(60)
    expect(seen).toEqual(["qr", "paired"])
})

test("a forced pairing default overrides the device's", () => {
    setPairingDefault("code")
    expect(prefersCodePairing()).toBe(true)
    setPairingDefault("qr")
    expect(prefersCodePairing()).toBe(false)
    setPairingDefault(null)
})

test("every language's sample questions are the four onboarding ones", async () => {
    for (const lang of ["en", "he", "es", "pt"] as const) {
        const q = await dummyOnboardingApi({ lang }).questions()
        expect("questions" in q && q.questions.map((x) => x.type)).toEqual(["multi", "multi", "single", "single"])
    }
})

test("the questionnaire has no visible Skip, and the host starts from the first step", async () => {
    const q = await Bun.file(new URL("./components/OnboardingQuestionnaire.tsx", import.meta.url)).text()
    expect(q).not.toMatch(/t\.skip\b/)
    expect(q).toContain("skipQuestionnaire()")
    const host = await Bun.file(new URL("./components/DummyOnboarding.tsx", import.meta.url)).text()
    expect(host).toContain("questionnaire: \"pair\"")
})
