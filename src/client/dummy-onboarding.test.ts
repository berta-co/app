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
    setPairingDefault("code")
    const api = dummyOnboardingApi({ lang: "en", fail: true, pairMs: 20 })
    expect(DUMMY_PAIR_MS).toBeGreaterThan(0)
    const { device_id } = await api.ensureDevice()
    const code = await api.pairCode(device_id, "+972501234567")
    expect(code.code).toMatch(/^[A-Z0-9]{4}-[A-Z0-9]{4}$/)
    expect((await api.pairingStatus(device_id)).status).toBe("waiting")
    await Bun.sleep(40)
    expect((await api.pairingStatus(device_id)).status).toBe("paired")
    const q = await api.questions()
    expect("questions" in q && q.questions.map((x) => [x.id, x.type])).toEqual([["want", "multi"], ["audience", "multi"], ["device", "single"]])
    expect(await api.answer("want", { q_want: ["birthdays"] })).toEqual({ done: false })
    expect(await api.answer("device", { q_device: "phone" })).toEqual({ done: true })
    expect(await api.sendTest()).toEqual({ error: "send_failed" })
    expect(await api.sendTest()).toEqual({ ok: true })
    await api.skipTest()
    const seen: string[] = []
    api.openQrSocket(device_id, (m) => seen.push(m.type))
    await Bun.sleep(60)
    expect(seen).toEqual(["qr", "paired"])
    setPairingDefault(null)
})

test("a forced pairing default overrides the device's", () => {
    setPairingDefault("code")
    expect(prefersCodePairing()).toBe(true)
    setPairingDefault("qr")
    expect(prefersCodePairing()).toBe(false)
    setPairingDefault(null)
})

test("every language's sample questions: three on a phone, no device question on a computer", async () => {
    for (const lang of ["en", "he", "es", "pt"] as const) {
        const types = async () => {
            const q = await dummyOnboardingApi({ lang }).questions()
            return "questions" in q && q.questions.map((x) => x.type)
        }
        setPairingDefault("code")
        expect(await types()).toEqual(["multi", "multi", "single"])
        setPairingDefault("qr")
        expect(await types()).toEqual(["multi", "multi"])
    }
    setPairingDefault(null)
})

test("the questionnaire has no visible Skip, and the host starts from the first step", async () => {
    const q = await Bun.file(new URL("./components/OnboardingQuestionnaire.tsx", import.meta.url)).text()
    expect(q).not.toMatch(/t\.skip\b/)
    expect(q).toContain("skipQuestionnaire()")
    const host = await Bun.file(new URL("./components/DummyOnboarding.tsx", import.meta.url)).text()
    expect(host).toContain("questionnaire: \"pair\"")
})

test("the preview's greeting step keeps the choices, adds contacts and schedules for the next time", async () => {
    setPairingDefault("code")
    const api = dummyOnboardingApi({ lang: "en" })
    expect(api.wantsGreeting()).toBe(false)
    await api.answer("want", { q_want: ["holidays"] })
    expect(api.wantsGreeting()).toBe(true)
    expect(await api.greeting()).toMatchObject({ occasion: null, design: null, contacts: [] })
    await api.chooseOccasion("christmas")
    await api.chooseDesign("christmas_snow")
    await api.importGoogle()
    expect((await api.greeting()).imported).toEqual([1, 2, 3])
    const { contact_id } = await api.addContact({ first_name: "Noa", last_name: "", phone: "+1 555 010 4477" })
    const data = await api.greeting()
    expect(data).toMatchObject({ occasion: "christmas", design: "christmas_snow" })
    expect(data.contacts.map((c) => c.contact_id)).toContain(contact_id)
    expect(data.contacts.length).toBeGreaterThan(1)
    expect((await api.scheduleGreeting({ contact_ids: [contact_id], time: "00:00" })).dtstart).toMatch(/-12-25T00:00:00$/)
    const found = (await api.fetchGroups()).groups
    const { group_ids } = await api.addGroups(found.slice(0, 2).map((g) => g.token))
    expect((await api.greeting()).groups.map((g) => g.group_id)).toEqual(group_ids)
    setPairingDefault(null)
})
