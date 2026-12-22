import { expect, test } from "bun:test"
import { deviceScheduleCount, gateNext, gateShows, holdStep, meters, openTab, pairTarget, sentCount, tabsFor } from "./derived"

const limits = { max_contacts: 50, max_groups: 10, bought_groups: 0, max_templates: 5, max_schedules: 50, bought_contacts: 0, bought_templates: 0, bought_schedules: 0, max_devices: 2, bought_devices: 0, max_daily_messages: 50, bought_daily_messages: 0, sent_24h: 0 }
const credits = { balance: 30, granted: 30, low: false }
const many = (n: number) => Array.from({ length: n }, () => ({}))
const sched = (completed: boolean, device_id = 1) => ({ completed, device_id })
const by = (ms: ReturnType<typeof meters>, key: string) => ms.find((m) => m.key === key)!

test("meters: messages (credits) first, then the last 24 hours, contacts, groups, templates, schedules, devices, with their texts", () => {
    const ms = meters({ contacts: many(3), groups: [], templates: many(1), schedules: [sched(false)], devices: [], credits, limits })
    expect(ms.map((m) => m.key)).toEqual(["credits", "daily_messages", "contacts", "groups", "templates", "schedules", "devices"])
    expect(by(meters({ contacts: [], groups: [], templates: [], schedules: [], devices: many(1), credits, limits }), "devices")).toMatchObject({ text: "1 / 2", level: "green" })
    expect(ms[0]).toMatchObject({ text: "0 / 30", used: 0, max: 30, pct: 0, level: "green" })
    expect(by(ms, "contacts")).toMatchObject({ text: "3 / 50", used: 3, max: 50, level: "green" })
})

test("limit meters turn yellow at 70 % and red at 90 % used", () => {
    expect(by(meters({ contacts: many(34), groups: [], templates: [], schedules: [], devices: [], credits, limits }), "contacts").level).toBe("green") // 68 %
    expect(by(meters({ contacts: many(35), groups: [], templates: [], schedules: [], devices: [], credits, limits }), "contacts").level).toBe("yellow") // 70 %
    expect(by(meters({ contacts: many(44), groups: [], templates: [], schedules: [], devices: [], credits, limits }), "contacts").level).toBe("yellow") // 88 %
    expect(by(meters({ contacts: many(45), groups: [], templates: [], schedules: [], devices: [], credits, limits }), "contacts").level).toBe("red") // 90 %
    expect(by(meters({ contacts: [], groups: [], templates: many(5), schedules: [], devices: [], credits, limits }), "templates")).toMatchObject({ pct: 100, level: "red" })
})

test("a limit of 0 counts as full", () => {
    const m = by(meters({ contacts: [], groups: [], templates: [], schedules: [], devices: [], credits, limits: { ...limits, max_contacts: 0 } }), "contacts")
    expect(m).toMatchObject({ pct: 100, level: "red", text: "0 / 0" })
})

test("schedules used ignores finished (completed) schedules", () => {
    const m = by(meters({ contacts: [], groups: [], templates: [], schedules: [sched(false), sched(true), sched(true), sched(false)], devices: [], credits, limits }), "schedules")
    expect(m.text).toBe("2 / 50")
})

test("messages meter shows sent / granted and fills with what was sent, like the limit meters", () => {
    const c = (balance: number, granted: number, low = false) => by(meters({ contacts: [], groups: [], templates: [], schedules: [], devices: [], credits: { balance, granted, low }, limits }), "credits")
    expect(c(80, 100)).toMatchObject({ text: "20 / 100", used: 20, max: 100, pct: 20, level: "green" })
    expect(c(30, 100).level).toBe("yellow") // 70 % sent
    expect(c(10, 100).level).toBe("red") // 90 % sent
    expect(c(5, 5, true)).toMatchObject({ text: "0 / 5", level: "red" }) // low credits are red even when little was sent
    expect(c(0, 0, true)).toMatchObject({ text: "0 / 0", pct: 100, level: "red" })
    expect(c(-3, 30, true)).toMatchObject({ text: "33 / 30", level: "red" })
    expect(c(-3, 30, true).pct).toBeGreaterThan(100) // callers clamp when drawing
})

test("sentCount is granted minus balance", () => {
    expect(sentCount({ balance: 12, granted: 30, low: false })).toBe(18)
})

test("deviceScheduleCount counts a device's schedules (finished ones too)", () => {
    const s = [sched(false, 1), sched(true, 1), sched(false, 2)]
    expect(deviceScheduleCount(s, 1)).toBe(2)
    expect(deviceScheduleCount(s, 2)).toBe(1)
    expect(deviceScheduleCount(s, 3)).toBe(0)
})

test("the 24 hour meter: sent of the limit, full when over it or when the limit is 0", () => {
    const m = (sent_24h: number, max_daily_messages: number) => by(meters({ contacts: [], groups: [], templates: [], schedules: [], devices: [], credits, limits: { ...limits, sent_24h, max_daily_messages } }), "daily_messages")
    expect(m(35, 50)).toMatchObject({ text: "35 / 50", level: "yellow" })
    expect(m(70, 50)).toMatchObject({ text: "70 / 50", level: "red" })
    expect(m(0, 0)).toMatchObject({ pct: 100, level: "red" })
})

test("Connections is a tab on computers, not on phones", () => {
    expect(openTab("#connections")).toBe("connections")
    expect(openTab("#connections", true)).toBe("contacts")
    expect(tabsFor(true)).not.toContain("connections")
    expect(tabsFor(false)).toContain("connections")
    expect(openTab("#analytics", true)).toBe("contacts")
    expect(tabsFor(true)).not.toContain("analytics")
    expect(tabsFor(false)).toContain("analytics")
})

test("openTab: the tab the hash names, else (unknown or empty hash) Contacts", () => {
    expect(openTab("#contacts")).toBe("contacts")
    expect(openTab("#setup")).toBe("setup")
    expect(openTab("#queue")).toBe("queue")
    for (const hash of ["", "#nope", "#devices", "#settings"]) expect(openTab(hash)).toBe("contacts")
})

test("pairTarget: the unpaired device ?pair names, else nothing", () => {
    const devices = [{ device_id: 1, paired: false }, { device_id: 2, paired: true }]
    expect(pairTarget("?pair=1", devices)).toBe(devices[0]!)
    for (const s of ["", "?pair=2", "?pair=3", "?pair=x", "?pair=1.5", "?pair="]) expect(pairTarget(s, devices)).toBeNull()
})

test("holdStep: only the test screen outlives the server's done, until released", () => {
    expect(holdStep("test", "done", false)).toBe("test")
    expect(holdStep("test", "done", true)).toBeNull() // Continue or Skip
    expect(holdStep("pair", "done", false)).toBeNull()
    expect(holdStep("questionnaire", "done", false)).toBeNull()
    expect(holdStep(null, "done", false)).toBeNull() // a fresh load
    expect(holdStep("test", "test", false)).toBeNull()
    expect(holdStep("test", "pair", false)).toBeNull()
})

// Drives the gate like the component: each server ping (`s`), then render, then the commit that records what was shown.
function run(steps: (string | undefined)[]): (string | null)[] {
    let gate = { rendered: null, released: false } as ReturnType<typeof gateNext>
    const shown: (string | null)[] = []
    for (const step of steps) {
        if (step === "release") {
            gate = gateNext(gate, last, "release")
            shown.push(gateShows(gate, last))
            continue
        }
        last = step as typeof last
        shown.push(gateShows(gate, last))
        gate = gateNext(gate, last)
    }
    return shown
}
let last: "pair" | "questionnaire" | "test" | "done" | undefined

test("gate: Send, store done, Continue -> dashboard", () => {
    expect(run(["test", "done", "release", "done"])).toEqual(["test", "test", null, null])
})
test("gate: the store is done before the response, Continue -> dashboard", () => {
    expect(run(["test", "done", "done", "release"])).toEqual(["test", "test", "test", null])
})
test("gate: a fresh load with done -> dashboard", () => {
    expect(run(["done", "done"])).toEqual([null, null])
})
test("gate: more pings after Continue stay on the dashboard", () => {
    expect(run(["test", "done", "release", "done", "done", "done"])).toEqual(["test", "test", null, null, null, null])
})
test("gate: done, logout, re-pair, done -> no test screen", () => {
    expect(run(["pair", "questionnaire", "test", "done", "release", "pair", "done"])).toEqual(["pair", "questionnaire", "test", "test", null, "pair", null])
    expect(run(["test", "done", "pair", "done"])).toEqual(["test", "test", "pair", null])
})
test("gate: Skip while the server says test, then done -> dashboard, never the success screen", () => {
    expect(run(["test", "release", "done"])).toEqual(["test", "test", null])
})
test("gate: Continue before the server reaches done, then done -> dashboard with one tap", () => {
    expect(run(["test", "release", "test", "done"])).toEqual(["test", "test", "test", null])
})
test("gate: a release then a real logout lets the next test be held again", () => {
    expect(run(["test", "release", "done", "pair", "test", "done"])).toEqual(["test", "test", null, "pair", "test", "test"])
})
test("gate: a release on an earlier step does not drop the test success screen", () => {
    expect(run(["questionnaire", "release", "test", "done"])).toEqual(["questionnaire", "questionnaire", "test", "test"])
    expect(run(["pair", "release", "questionnaire", "release", "test", "done"])).toEqual(["pair", "pair", "questionnaire", "questionnaire", "test", "test"])
    expect(run(["pair", "release", "questionnaire", "release", "test", "done", "release", "done"])).toEqual(["pair", "pair", "questionnaire", "questionnaire", "test", "test", null, null])
})

test("holdStep: the greeting step's success screen stays until Continue too", () => {
    expect(holdStep("greeting", "done", false)).toBe("greeting")
    expect(holdStep("greeting", "done", true)).toBeNull()
    const gate = gateNext({ rendered: "greeting", released: false }, "done", "release")
    expect(gateShows(gate, "done")).toBeNull()
})
