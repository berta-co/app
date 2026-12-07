import { expect, test } from "bun:test"
import { MAX_PAIRINGS, PAIR_ATTEMPTS_PER_HOUR } from "../src/limits"
import { PairingSlots } from "./pairing-slots"

const HOUR = 3600_000

test("20 pairings at once, 10 attempts per user an hour", () => {
    expect([MAX_PAIRINGS, PAIR_ATTEMPTS_PER_HOUR]).toEqual([20, 10])
})

test("one pairing per user at a time", () => {
    const slots = new PairingSlots()
    expect(slots.start(1, 0)).toBe("ok")
    expect(slots.start(1, 0)).toBe("busy")
    slots.end(1)
    expect(slots.start(1, 0)).toBe("ok")
})

test("a limit for all users together; a finished pairing frees its place", () => {
    const slots = new PairingSlots()
    for (let u = 1; u <= MAX_PAIRINGS; u++) expect(slots.start(u, 0)).toBe("ok")
    expect(slots.start(999, 0)).toBe("full")
    slots.end(1)
    expect(slots.start(999, 0)).toBe("ok")
})

test("a user's attempts are limited per sliding hour", () => {
    const slots = new PairingSlots()
    for (let i = 0; i < PAIR_ATTEMPTS_PER_HOUR; i++) {
        expect(slots.start(1, i * 1000)).toBe("ok")
        slots.end(1)
    }
    expect(slots.start(1, HOUR - 1)).toBe("rate")
    expect(slots.start(2, HOUR - 1)).toBe("ok")
    expect(slots.start(1, HOUR)).toBe("ok") // the first attempt is an hour old
})

test("refused attempts are not counted", () => {
    const slots = new PairingSlots()
    slots.start(1, 0)
    for (let i = 0; i < 50; i++) expect(slots.start(1, 0)).toBe("busy")
    slots.end(1)
    expect(slots.start(1, 0)).toBe("ok")
})

test("refusal ignores the user's own place when replacing, and takes nothing", () => {
    const slots = new PairingSlots()
    expect(slots.refusal(1, 0)).toBeNull()
    expect(slots.start(1, 0)).toBe("ok")
    expect(slots.refusal(1, 0)).toBe("busy")
    expect(slots.refusal(1, 0, true)).toBeNull()
    for (let u = 2; u <= MAX_PAIRINGS; u++) slots.start(u, 0)
    expect(slots.refusal(999, 0)).toBe("full")
    expect(slots.refusal(1, 0, true)).toBeNull()
    slots.end(1)
    expect(slots.start(1, 0)).toBe("ok") // nothing was taken by asking
})

test("refusal answers rate, also when replacing", () => {
    const slots = new PairingSlots()
    for (let i = 0; i < PAIR_ATTEMPTS_PER_HOUR; i++) {
        slots.start(1, 0)
        if (i < PAIR_ATTEMPTS_PER_HOUR - 1) slots.end(1)
    }
    expect(slots.refusal(1, 0, true)).toBe("rate")
})
