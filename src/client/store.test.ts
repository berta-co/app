import { expect, test } from "bun:test"
import { createStore } from "./store"

const tick = () => new Promise((r) => setTimeout(r, 0))
const deferred = <T>() => {
    let resolve!: (v: T) => void
    let reject!: (e: unknown) => void
    const promise = new Promise<T>((a, b) => ((resolve = a), (reject = b)))
    return { promise, resolve, reject }
}
/** A load function that records its calls and answers from a queue of controllable promises. */
const loader = <T>() => {
    const pending: ReturnType<typeof deferred<T>>[] = []
    const load = () => {
        const d = deferred<T>()
        pending.push(d)
        return d.promise
    }
    return { load, pending, calls: () => pending.length }
}

test("a seeded store starts ready and fresh, an unseeded one starts idle and stale", () => {
    const seeded = createStore(async () => 2, { seed: 1 })
    expect(seeded.get()).toEqual({ data: 1, status: "ready", stale: false })
    const empty = createStore(async () => 2)
    expect(empty.get()).toEqual({ data: undefined, status: "idle", stale: true })
})

test("refetch shares an in-flight request: five calls, one load", async () => {
    const l = loader<number>()
    const s = createStore(l.load, { seed: 0 })
    const all = [s.refetch(), s.refetch(), s.refetch(), s.refetch(), s.refetch()]
    expect(l.calls()).toBe(1)
    expect(s.get().status).toBe("loading")
    l.pending[0]!.resolve(7)
    await Promise.all(all)
    expect(s.get()).toEqual({ data: 7, status: "ready", stale: false })
})

test("a burst of invalidate() in one tick with a subscriber causes one load", async () => {
    const l = loader<number>()
    const s = createStore(l.load, { seed: 0 })
    s.subscribe(() => {})
    for (let i = 0; i < 5; i++) s.invalidate()
    await tick()
    expect(l.calls()).toBe(1)
    l.pending[0]!.resolve(1)
    await tick()
    expect(l.calls()).toBe(1)
    expect(s.get().data).toBe(1)
})

test("an invalidate while a load is in flight triggers exactly one follow-up load, and its data wins", async () => {
    const l = loader<number>()
    const s = createStore(l.load, { seed: 0 })
    s.subscribe(() => {})
    s.invalidate()
    await tick()
    expect(l.calls()).toBe(1)
    s.invalidate()
    s.invalidate()
    await tick()
    expect(l.calls()).toBe(1) // still the first one in flight
    l.pending[0]!.resolve(1)
    await tick()
    expect(l.calls()).toBe(2)
    l.pending[1]!.resolve(2)
    await tick()
    expect(l.calls()).toBe(2)
    expect(s.get()).toEqual({ data: 2, status: "ready", stale: false })
})

test("invalidate without subscribers, or while the page is hidden, only marks the store stale", async () => {
    const l = loader<number>()
    let visible = true
    const s = createStore(l.load, { seed: 0, isVisible: () => visible })
    s.invalidate()
    await tick()
    expect(l.calls()).toBe(0)
    expect(s.get().stale).toBe(true)
    visible = false
    s.subscribe(() => {}) // subscribing while hidden must not load either
    await tick()
    expect(l.calls()).toBe(0)
    s.invalidate()
    await tick()
    expect(l.calls()).toBe(0)
})

test("the first subscriber loads a stale store; a fresh one is left alone", async () => {
    const l = loader<number>()
    const stale = createStore(l.load, { seed: 0 })
    stale.invalidate()
    stale.subscribe(() => {})
    await tick()
    expect(l.calls()).toBe(1)
    const l2 = loader<number>()
    const fresh = createStore(l2.load, { seed: 0 })
    fresh.subscribe(() => {})
    await tick()
    expect(l2.calls()).toBe(0)
})

test("refetchIfStale loads a stale, subscribed, visible store once", async () => {
    const l = loader<number>()
    let visible = false
    const s = createStore(l.load, { seed: 0, isVisible: () => visible })
    s.subscribe(() => {})
    s.invalidate()
    await tick()
    expect(l.calls()).toBe(0)
    visible = true
    void s.refetchIfStale()
    void s.refetchIfStale()
    expect(l.calls()).toBe(1)
    l.pending[0]!.resolve(5)
    await tick()
    void s.refetchIfStale() // fresh now
    expect(l.calls()).toBe(1)
    expect(s.get().data).toBe(5)
})

test("a failing load keeps the last data, reports an error and stays stale; the next refetch recovers", async () => {
    const l = loader<number>()
    const s = createStore(l.load, { seed: 1 })
    const p = s.refetch()
    l.pending[0]!.reject(new Error("boom"))
    await p // never rejects
    expect(s.get()).toEqual({ data: 1, status: "error", stale: true })
    const p2 = s.refetch()
    l.pending[1]!.resolve(2)
    await p2
    expect(s.get()).toEqual({ data: 2, status: "ready", stale: false })
})

test("set() replaces the data and marks it ready and fresh", () => {
    const s = createStore(async () => 0)
    s.set(9)
    expect(s.get()).toEqual({ data: 9, status: "ready", stale: false })
})

test("subscribe notifies on changes, unsubscribe stops it, and snapshots are stable between changes", async () => {
    const l = loader<number>()
    const s = createStore(l.load, { seed: 0 })
    let n = 0
    const off = s.subscribe(() => void n++)
    const before = s.get()
    expect(s.get()).toBe(before)
    const p = s.refetch()
    expect(n).toBe(1) // loading
    l.pending[0]!.resolve(1)
    await p
    expect(n).toBe(2) // ready
    off()
    s.set(3)
    expect(n).toBe(2)
})

test("invalidate resolves only after the follow-up of a load already in flight", async () => {
    const l = loader<number>()
    const s = createStore(l.load, { seed: 0 })
    s.subscribe(() => {})
    void s.refetch()
    let done = false
    const p = s.invalidate().then(() => (done = true))
    l.pending[0]!.resolve(1)
    await tick()
    expect(done).toBe(false)
    expect(l.calls()).toBe(2)
    l.pending[1]!.resolve(2)
    await p
    expect(s.get().data).toBe(2)
})

test("every invalidate of a burst resolves when the one load finishes", async () => {
    const l = loader<number>()
    const s = createStore(l.load, { seed: 0 })
    s.subscribe(() => {})
    let done = 0
    const all = Promise.all([1, 2, 3].map(() => s.invalidate().then(() => done++)))
    await tick()
    expect(l.calls()).toBe(1)
    expect(done).toBe(0)
    l.pending[0]!.resolve(1)
    await all
    expect(s.get().data).toBe(1)
    expect(l.calls()).toBe(1)
})

test("invalidate of a store nobody shows resolves at once and leaves it stale", async () => {
    const l = loader<number>()
    const s = createStore(l.load, { seed: 0 })
    await s.invalidate()
    expect(l.calls()).toBe(0)
    expect(s.get().stale).toBe(true)
})

test("a failed load resolves invalidate and keeps the store stale", async () => {
    const l = loader<number>()
    const s = createStore(l.load, { seed: 0 })
    s.subscribe(() => {})
    const p = s.invalidate()
    await tick()
    l.pending[0]!.reject(new Error("offline"))
    await p
    expect(s.get()).toEqual({ data: 0, status: "error", stale: true })
})
