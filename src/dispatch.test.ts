import { afterEach, beforeEach, expect, spyOn, test, type Mock } from "bun:test"
import { queueRuns, setEnqueue } from "./dispatch"
import { LOOKAHEAD_MS, RUN_LATE_MS, SEND_JOB_INTERVAL_MS } from "./limits"
import type { QueuedRun } from "./runs"

/** What a failure logs is expected here: kept out of the test output. */
let logged: Mock<typeof console.error>
beforeEach(() => void (logged = spyOn(console, "error").mockImplementation(() => {})))
afterEach(() => {
    logged.mockRestore()
    setEnqueue(null)
})

const run = (run_id: number, inMs: number): QueuedRun => ({ run_id, device_id: 1, at: new Date(Date.now() + inMs) })
const capture = () => {
    const calls: QueuedRun[][] = []
    setEnqueue(async (runs) => void calls.push(runs))
    return calls
}

test("the planner looks three of its intervals ahead", () => {
    expect(LOOKAHEAD_MS).toBe(3 * SEND_JOB_INTERVAL_MS)
})

test("queueRuns hands over the runs due within the lookahead, and no others", async () => {
    const calls = capture()
    const late = run(1, -RUN_LATE_MS / 2)
    const soon = run(2, LOOKAHEAD_MS - 1000)
    queueRuns([late, soon, run(3, LOOKAHEAD_MS + 60_000)])
    await Bun.sleep(10)
    expect(calls).toEqual([[late, soon]])
})

test("with nothing due soon the worker is not asked", async () => {
    const calls = capture()
    queueRuns([])
    queueRuns([run(1, LOOKAHEAD_MS + 60_000)])
    await Bun.sleep(10)
    expect(calls).toEqual([])
})

test("queueRuns does not wait for the worker", () => {
    setEnqueue(() => new Promise(() => {}))
    expect(queueRuns([run(1, 0)])).toBeUndefined()
})

for (const [how, broken] of [
    ["rejects", async () => { throw new Error("worker down") }],
    ["throws", () => { throw new Error("worker down") }],
] as const)
    test(`queueRuns swallows an enqueue that ${how}, and logs it`, async () => {
        setEnqueue(broken)
        expect(() => queueRuns([run(1, 0)])).not.toThrow()
        await Bun.sleep(10)
        expect(logged).toHaveBeenCalledTimes(1)
    })
