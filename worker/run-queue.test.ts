import { expect, setSystemTime, spyOn, test } from "bun:test"
import type { QueuedRun } from "../src/runs"
import { RunQueue } from "./run-queue"

const run = (run_id: number, over: Partial<QueuedRun> = {}): QueuedRun => ({ run_id, device_id: 1, at: new Date(), ...over })
const later = (ms: number) => new Date(Date.now() + ms)
const tick = () => Bun.sleep(20)

/** A `process` whose runs stay in progress until the test settles them. */
const held = () => {
    const calls: number[] = []
    const open = new Map<number, { done: () => void; fail: (e: Error) => void }>()
    const process = (id: number) => {
        calls.push(id)
        return new Promise<void>((done, fail) => open.set(id, { done, fail }))
    }
    const finish = async (id: number) => {
        open.get(id)!.done()
        await tick()
    }
    return { calls, open, process, finish }
}

/** A gate that is closed until `open` is called. */
const closedGate = () => {
    let open!: () => void
    const opened = new Promise<void>((r) => (open = r))
    return { gate: () => opened, open }
}

const noGap = { gapMs: () => 0 }

test("processes a run at its time, not before", async () => {
    const p = held()
    const q = new RunQueue(p.process, noGap)
    expect(q.push(run(1, { at: later(80) }))).toBe(true)
    await Bun.sleep(30)
    expect(p.calls).toEqual([])
    await Bun.sleep(100)
    expect(p.calls).toEqual([1])
    q.stop()
})

test("a push of a processing run is ignored", async () => {
    const p = held()
    const q = new RunQueue(p.process, noGap)
    const r = run(1)
    q.push(r)
    await tick()
    expect(q.push(r)).toBe(false)
    expect(q.push(run(1, { device_id: 2, at: later(10) }))).toBe(false)
    await p.finish(1)
    expect(p.calls).toEqual([1])
    expect(q.size).toBe(0)
    q.stop()
})

test("pushing a waiting run replaces it", async () => {
    const p = held()
    const q = new RunQueue(p.process, noGap)
    q.push(run(1, { at: later(60_000) }))
    expect(q.push(run(1))).toBe(true)
    expect(q.size).toBe(1)
    await tick()
    expect(p.calls).toEqual([1])
    await p.finish(1)
    expect(p.calls).toEqual([1])
    expect(q.size).toBe(0)
    q.stop()
})

test("a replaced time cancels the old one", async () => {
    const p = held()
    const q = new RunQueue(p.process, noGap)
    q.push(run(1, { at: later(30) }))
    q.push(run(1, { at: later(60_000) }))
    await Bun.sleep(70)
    expect(p.calls).toEqual([])
    expect(q.size).toBe(1)
    q.stop()
})

test("a run waiting for its busy device can be moved to a later time", async () => {
    const p = held()
    const q = new RunQueue(p.process, noGap)
    q.push(run(1))
    q.push(run(2))
    await tick()
    expect(q.push(run(2, { at: later(80) }))).toBe(true)
    await p.finish(1)
    expect(p.calls).toEqual([1])
    await Bun.sleep(100)
    expect(p.calls).toEqual([1, 2])
    q.stop()
})

test("a run waiting for its busy device can be moved to another device", async () => {
    const p = held()
    const q = new RunQueue(p.process, noGap)
    q.push(run(1))
    q.push(run(2))
    await tick()
    q.push(run(2, { device_id: 2 }))
    await tick()
    expect(p.calls).toEqual([1, 2])
    await p.finish(1)
    await p.finish(2)
    expect(p.calls).toEqual([1, 2])
    expect(q.size).toBe(0)
    q.stop()
})

test("pushing a due run again while it waits processes it once", async () => {
    const p = held()
    const q = new RunQueue(p.process, noGap)
    q.push(run(1))
    q.push(run(2))
    await tick()
    q.push(run(2))
    q.push(run(2))
    expect(q.size).toBe(2)
    await p.finish(1)
    await p.finish(2)
    expect(p.calls).toEqual([1, 2])
    q.stop()
})

test("one run per device at a time, oldest first", async () => {
    const p = held()
    const q = new RunQueue(p.process, noGap)
    const t = Date.now()
    q.push(run(1, { at: new Date(t - 10) }))
    q.push(run(2, { at: new Date(t - 30) }))
    q.push(run(3, { at: new Date(t - 20) }))
    await tick()
    expect(p.calls).toEqual([2])
    await p.finish(2)
    expect(p.calls).toEqual([2, 3])
    await p.finish(3)
    expect(p.calls).toEqual([2, 3, 1])
    q.stop()
})

test("no more than maxSending devices at once", async () => {
    const p = held()
    const q = new RunQueue(p.process, { ...noGap, maxSending: 2 })
    for (const id of [1, 2, 3]) q.push(run(id, { device_id: id }))
    await tick()
    expect(p.calls).toEqual([1, 2])
    await p.finish(1)
    expect(p.calls).toEqual([1, 2, 3])
    q.stop()
})

test("a device waiting for its turn goes before the next run of the device that had it", async () => {
    const p = held()
    const q = new RunQueue(p.process, { ...noGap, maxSending: 1 })
    q.push(run(1))
    q.push(run(2))
    q.push(run(3, { device_id: 2 }))
    await tick()
    await p.finish(1)
    expect(p.calls).toEqual([1, 3])
    await p.finish(3)
    expect(p.calls).toEqual([1, 3, 2])
    q.stop()
})

test("a device pauses after a run, also for a run pushed during the pause", async () => {
    const times: number[] = []
    const q = new RunQueue(async () => void times.push(Date.now()), { gapMs: () => 80 })
    q.push(run(1))
    await tick()
    q.push(run(2))
    await Bun.sleep(150)
    expect(times.length).toBe(2)
    expect(times[1]! - times[0]!).toBeGreaterThanOrEqual(75)
    q.stop()
})

test("a pausing device holds no sending slot", async () => {
    const calls: number[] = []
    const q = new RunQueue(async (id) => void calls.push(id), { gapMs: () => 60_000, maxSending: 1 })
    q.push(run(1))
    q.push(run(2, { device_id: 2 }))
    await tick()
    expect(calls).toEqual([1, 2])
    q.stop()
})

test("a throwing run is dropped and can be pushed again", async () => {
    const p = held()
    const errors: [number, unknown][] = []
    const q = new RunQueue(p.process, { ...noGap, onError: (id, e) => errors.push([id, e]) })
    q.push(run(1))
    q.push(run(2))
    await tick()
    const boom = new Error("boom")
    p.open.get(1)!.fail(boom)
    await tick()
    expect(errors).toEqual([[1, boom]])
    expect(p.calls).toEqual([1, 2])
    await p.finish(2)
    expect(p.calls).toEqual([1, 2])
    expect(q.size).toBe(0)
    expect(q.push(run(1))).toBe(true)
    await tick()
    expect(p.calls).toEqual([1, 2, 1])
    q.stop()
})

test("default onError reports to Discord", async () => {
    const { resetDiscord, setDiscord } = await import("../src/discord")
    resetDiscord()
    const sent: string[] = []
    const url = process.env.DISCORD_WEBHOOK_URL
    process.env.DISCORD_WEBHOOK_URL = "https://discord.test/hook"
    setDiscord((async (_u: string, init: RequestInit) => {
        sent.push(JSON.parse(String(init.body)).content)
        return new Response(null, { status: 204 })
    }) as unknown as typeof fetch)
    const origError = console.error
    console.error = () => {}
    try {
        const q = new RunQueue(async () => { throw new Error("run exploded") }, noGap)
        q.push(run(7))
        await Bun.sleep(80)
        q.stop()
        expect(sent.length).toBe(1)
        expect(sent[0]).toContain("worker queue")
        expect(sent[0]).toContain("run exploded")
    } finally {
        console.error = origError
        setDiscord(null)
        if (url === undefined) delete process.env.DISCORD_WEBHOOK_URL
        else process.env.DISCORD_WEBHOOK_URL = url
    }
})

test("waits at the gate, and drain waits for the runs in progress", async () => {
    const p = held()
    const g = closedGate()
    const q = new RunQueue(p.process, { ...noGap, gate: g.gate })
    q.push(run(1))
    q.push(run(2))
    await tick()
    expect(p.calls).toEqual([])
    g.open()
    await tick()
    expect(p.calls).toEqual([1])

    let left: number | undefined
    const drained = q.drain(1000).then((n) => (left = n))
    await tick()
    expect(left).toBeUndefined()
    await p.finish(1)
    await drained
    expect(left).toBe(0)
    expect(p.calls).toEqual([1])
    expect(q.size).toBe(0)
    expect(q.push(run(3))).toBe(false)
})

test("a run replaced while at the gate is processed as replaced", async () => {
    const p = held()
    const g = closedGate()
    const q = new RunQueue(p.process, { ...noGap, gate: g.gate })
    q.push(run(1))
    q.push(run(2, { device_id: 2 }))
    await tick()
    expect(q.push(run(1, { at: later(60_000) }))).toBe(true)
    expect(q.push(run(2, { device_id: 3 }))).toBe(true)
    g.open()
    await tick()
    expect(p.calls).toEqual([2])
    expect(q.size).toBe(2)
    q.stop()
})

test("an older run pushed while the device is at the gate goes first", async () => {
    const p = held()
    const g = closedGate()
    const q = new RunQueue(p.process, { ...noGap, gate: g.gate })
    q.push(run(1))
    await tick()
    q.push(run(2, { at: later(-1000) }))
    g.open()
    await tick()
    expect(p.calls).toEqual([2])
    q.stop()
})

test("the gate is asked before every run", async () => {
    const p = held()
    let gate = Promise.resolve()
    const q = new RunQueue(p.process, { ...noGap, gate: () => gate })
    q.push(run(1))
    q.push(run(2))
    await tick()
    const g = closedGate()
    gate = g.gate()
    await p.finish(1)
    expect(p.calls).toEqual([1])
    g.open()
    await tick()
    expect(p.calls).toEqual([1, 2])
    q.stop()
})

test("drain does not wait for a run held at the gate or waiting for a slot", async () => {
    const p = held()
    const q = new RunQueue(p.process, { ...noGap, maxSending: 1, gate: () => new Promise<void>(() => {}) })
    q.push(run(1))
    q.push(run(2, { device_id: 2 }))
    await tick()
    expect(await q.drain(1000)).toBe(0)
    await tick()
    expect(p.calls).toEqual([])
    expect(q.size).toBe(0)
})

test("drain gives up after its timeout and says how many are still in progress", async () => {
    const p = held()
    const q = new RunQueue(p.process, noGap)
    q.push(run(1))
    q.push(run(2, { device_id: 2 }))
    await tick()
    expect(await q.drain(30)).toBe(2)
})

test("drain does not wait for a pause, and nothing starts after it", async () => {
    const calls: number[] = []
    const q = new RunQueue(async (id) => void calls.push(id), { gapMs: () => 60_000 })
    q.push(run(1))
    q.push(run(2))
    q.push(run(3, { at: later(30) }))
    await tick()
    expect(await q.drain(1000)).toBe(0)
    await Bun.sleep(50)
    expect(calls).toEqual([1])
})

test("an onError that throws does not leave the device stuck", async () => {
    const logged = spyOn(console, "error").mockImplementation(() => {})
    try {
        const calls: number[] = []
        const process = async (id: number) => {
            calls.push(id)
            if (id === 1) throw new Error("boom")
        }
        const q = new RunQueue(process, { ...noGap, onError: () => { throw new Error("onError broke") } })
        q.push(run(1))
        q.push(run(2))
        await tick()
        expect(calls).toEqual([1, 2])
        q.push(run(3))
        await tick()
        expect(calls).toEqual([1, 2, 3])
        expect(q.size).toBe(0)
        expect(await q.drain(1000)).toBe(0)
        expect(logged).toHaveBeenCalled()
    } finally {
        logged.mockRestore()
    }
})

for (const [how, broken] of [
    ["rejects", () => Promise.reject(new Error("gate broke"))],
    ["throws", (): Promise<void> => { throw new Error("gate broke") }],
] as const)
    test(`a gate that ${how} drops the run, reports it and does not leave the device stuck`, async () => {
        const p = held()
        const errors: [number, string][] = []
        let gate: () => Promise<void> = broken
        const q = new RunQueue(p.process, { ...noGap, maxSending: 1, gate: () => gate(), onError: (id, e) => errors.push([id, (e as Error).message]) })
        q.push(run(1))
        q.push(run(2))
        await tick()
        expect(p.calls).toEqual([])
        expect(errors).toEqual([[1, "gate broke"], [2, "gate broke"]])
        expect(q.size).toBe(0)
        gate = () => Promise.resolve()
        q.push(run(1))
        await tick()
        expect(p.calls).toEqual([1])
        q.stop()
    })

test("a run with an invalid time is refused and reported", async () => {
    const p = held()
    const errors: number[] = []
    const q = new RunQueue(p.process, { ...noGap, onError: (id) => errors.push(id) })
    q.push(run(1, { at: later(60_000) }))
    expect(q.push(run(1, { at: new Date(Number.NaN) }))).toBe(false)
    expect(q.push(run(2, { at: new Date("nonsense") }))).toBe(false)
    await tick()
    expect(p.calls).toEqual([])
    expect(errors).toEqual([1, 2])
    // The waiting run of the same id stays.
    expect(q.size).toBe(1)
    q.stop()
})

test("stop cancels waiting runs", async () => {
    const p = held()
    const q = new RunQueue(p.process, noGap)
    q.push(run(1, { at: later(30) }))
    q.push(run(2))
    q.stop()
    await Bun.sleep(60)
    expect(p.calls).toEqual([])
    expect(q.size).toBe(0)
})

test("a run further off than one timer can wait is not processed early", async () => {
    const longest = 2 ** 31 - 1
    const start = Date.now()
    const armed: { fire: () => void; ms: number }[] = []
    const real = globalThis.setTimeout
    const p = held()
    const q = new RunQueue(p.process, noGap)
    try {
        setSystemTime(new Date(start))
        globalThis.setTimeout = ((fire: () => void, ms: number) => (armed.push({ fire, ms }), real(() => {}, 0))) as unknown as typeof setTimeout
        q.push(run(1, { at: new Date(start + longest + 5000) }))
        expect(armed.map((a) => a.ms)).toEqual([longest])
        setSystemTime(new Date(start + longest))
        armed[0]!.fire()
        expect(armed.map((a) => a.ms)).toEqual([longest, 5000])
        expect(p.calls).toEqual([])
        setSystemTime(new Date(start + longest + 5000))
        armed[1]!.fire()
    } finally {
        globalThis.setTimeout = real
        setSystemTime()
    }
    await tick()
    expect(p.calls).toEqual([1])
    q.stop()
})
