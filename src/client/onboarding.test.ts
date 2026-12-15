import { afterEach, describe, expect, test } from "bun:test"
import { codeGroups, computerTip, pairMode, prefersCodePairing, testAfterFailure } from "./onboarding-api"

const realMatchMedia = globalThis.matchMedia
/** A matchMedia for a screen: evaluates `(pointer: …)` and `(max-width|max-height: …px)` conditions, `and` within a query, `,` between queries. */
const fakeScreen = (screen: { pointer: "coarse" | "fine"; width: number; height: number }) => {
    const holds = (cond: string) => {
        const pointer = /pointer: (\w+)/.exec(cond)
        if (pointer) return pointer[1] === screen.pointer
        const max = /max-(width|height): (\d+)px/.exec(cond)
        return !!max && screen[max[1] as "width" | "height"] <= Number(max[2])
    }
    globalThis.matchMedia = ((query: string) => ({ matches: query.split(",").some((q) => q.split(" and ").every(holds)) })) as unknown as typeof matchMedia
}
afterEach(() => void (globalThis.matchMedia = realMatchMedia))

describe("prefersCodePairing", () => {
    test("a phone (coarse pointer, small screen) pairs by code, held either way", () => {
        fakeScreen({ pointer: "coarse", width: 390, height: 844 })
        expect(prefersCodePairing()).toBe(true)
        fakeScreen({ pointer: "coarse", width: 844, height: 390 })
        expect(prefersCodePairing()).toBe(true)
    })
    test("a computer (fine pointer) pairs by QR code, even in a narrow window", () => {
        fakeScreen({ pointer: "fine", width: 1440, height: 900 })
        expect(prefersCodePairing()).toBe(false)
        fakeScreen({ pointer: "fine", width: 400, height: 900 })
        expect(prefersCodePairing()).toBe(false)
    })
    test("a large touch screen pairs by QR code", () => {
        fakeScreen({ pointer: "coarse", width: 1366, height: 1024 })
        expect(prefersCodePairing()).toBe(false)
    })
})

describe("pairMode", () => {
    test("defaults to code on a phone and QR elsewhere", () => {
        expect(pairMode(true, null)).toBe("code")
        expect(pairMode(false, null)).toBe("qr")
    })
    test("the user's toggle wins over the default", () => {
        expect(pairMode(true, "qr")).toBe("qr")
        expect(pairMode(false, "code")).toBe("code")
    })
})

describe("computerTip", () => {
    test("shows on a phone once a computer is ticked in the device question", () => {
        expect(computerTip("device", ["computer"], true)).toBe(true)
        expect(computerTip("device", ["phone", "computer"], true)).toBe(true)
    })
    test("stays hidden without a computer, on a computer, or in another question", () => {
        expect(computerTip("device", ["phone"], true)).toBe(false)
        expect(computerTip("device", [], true)).toBe(false)
        expect(computerTip("device", ["computer"], false)).toBe(false)
        expect(computerTip("want", ["computer"], true)).toBe(false)
    })
})

describe("testAfterFailure", () => {
    test("Skip shows only after a failed send", () => {
        expect(testAfterFailure(null)).toBe(false)
        expect(testAfterFailure({ ok: true })).toBe(false)
        expect(testAfterFailure({ error: "send_failed" })).toBe(true)
    })
    test("only failures the server records allow Skip", () => {
        expect(testAfterFailure({ error: "device_not_paired" })).toBe(false) // back to pairing instead
        expect(testAfterFailure({ error: "unavailable" })).toBe(false) // no answer: nothing was recorded
        expect(testAfterFailure({ error: "not_failed" })).toBe(false)
    })
    test("too soon is a wait, not a failure", () => {
        expect(testAfterFailure({ error: "too_soon" })).toBe(false)
    })
})

describe("codeGroups", () => {
    test("splits a link code into groups of four", () => {
        expect(codeGroups("ABCD1234")).toEqual(["ABCD", "1234"])
        expect(codeGroups("ABCD-1234")).toEqual(["ABCD", "1234"])
    })
})
