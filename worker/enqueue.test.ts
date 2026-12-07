import { expect, test } from "bun:test"
import { WORKER_MAX_MESSAGES } from "../src/limits"
import { parseEnqueue } from "./enqueue"

const item = (over: object = {}) => ({ run_id: 1, device_id: 2, at: "2027-01-01T09:00:00.000Z", ...over })

test("valid runs are accepted, with real dates", () => {
    expect(parseEnqueue({ messages: [item()] })).toEqual({ runs: [{ run_id: 1, device_id: 2, at: new Date("2027-01-01T09:00:00.000Z") }], rejected: [] })
})

test("a malformed item is skipped and reported; the others are accepted", () => {
    const p = parseEnqueue({ messages: [item({ run_id: 1 }), item({ run_id: 2, device_id: -1 }), item({ run_id: "3" }), "junk", null, item({ run_id: 4 })] })!
    expect(p.runs.map((r) => r.run_id)).toEqual([1, 4])
    expect(p.rejected.map((r) => r.run_id)).toEqual([2, "?", "?", "?"])
    expect(p.rejected[0]!.reason).toContain("device_id")
    expect(p.rejected[1]!.reason).toContain("run_id")
})

test.each([
    ["not a date", "tomorrow"],
    ["empty", ""],
    ["an impossible date", "2027-02-30T09:00:00.000Z"],
    ["without a time zone", "2027-01-01T09:00:00"],
    ["a number", 0],
    ["null", null],
    ["missing", undefined],
])("a time that is %s rejects that item only", (_what, at) => {
    const p = parseEnqueue({ messages: [item({ run_id: 7, at }), item({ run_id: 8 })] })!
    expect(p.runs.map((r) => r.run_id)).toEqual([8])
    expect(p.rejected).toHaveLength(1)
    expect(p.rejected[0]!.run_id).toBe(7)
    expect(p.rejected[0]!.reason).toContain("at")
})

test("a body that is not a list of runs is refused as a whole", () => {
    for (const body of [null, {}, { messages: "x" }, { messages: Array.from({ length: WORKER_MAX_MESSAGES + 1 }, () => item()) }]) expect(parseEnqueue(body)).toBeNull()
})
