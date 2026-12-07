import { expect, test } from "bun:test"
import { STORE_NAMES, type StoreName } from "../store-names"
import { attachPoll, attachServiceWorker, attachVisibility, createLive, receivingLive, registerToken } from "./live"

/** Stores that only count calls, and a timer we advance by hand. */
const harness = () => {
    const counts = Object.fromEntries(STORE_NAMES.map((n) => [n, { invalidate: 0 }])) as Record<StoreName, { invalidate: number }>
    const stores = Object.fromEntries(STORE_NAMES.map((n) => [n, { invalidate: () => void counts[n].invalidate++ }])) as Record<StoreName, { invalidate(): void }>
    let queued: (() => void) | null = null
    const timers = { setTimer: (fn: () => void) => ((queued = fn), 1 as unknown as ReturnType<typeof setTimeout>), clearTimer: () => void (queued = null) }
    return { counts, stores, timers, fire: () => { const f = queued; queued = null; f?.() }, pending: () => queued !== null }
}

test("a burst of events for one store causes one invalidate", () => {
    const h = harness()
    const live = createLive(h.stores, h.timers)
    for (let i = 0; i < 5; i++) live.receive(["contacts"])
    expect(h.counts.contacts.invalidate).toBe(0) // debounced
    h.fire()
    expect(h.counts.contacts.invalidate).toBe(1)
})

test("several stores in one event, or across a burst, are each invalidated once", () => {
    const h = harness()
    const live = createLive(h.stores, h.timers)
    live.receive(["contacts", "schedules"])
    live.receive(["schedules", "credits"])
    h.fire()
    expect(h.counts.contacts.invalidate).toBe(1)
    expect(h.counts.schedules.invalidate).toBe(1)
    expect(h.counts.credits.invalidate).toBe(1)
    expect(h.counts.devices.invalidate).toBe(0)
})

test("unknown names are ignored and an empty event schedules nothing", () => {
    const h = harness()
    const live = createLive(h.stores, h.timers)
    live.receive(["nonsense", "usage", "attempts"])
    live.receive([])
    expect(h.pending()).toBe(false)
    h.fire()
    for (const n of STORE_NAMES) expect(h.counts[n].invalidate).toBe(0)
})

test("a second burst after the flush flushes again", () => {
    const h = harness()
    const live = createLive(h.stores, h.timers)
    live.receive(["me"])
    h.fire()
    live.receive(["me"])
    h.fire()
    expect(h.counts.me.invalidate).toBe(2)
})

test("a service-worker message of type berta-live is relayed; other messages are not", () => {
    const h = harness()
    const live = createLive(h.stores, h.timers)
    const sw = new EventTarget()
    const detach = attachServiceWorker(live, sw)
    const send = (data: unknown) => sw.dispatchEvent(Object.assign(new Event("message"), { data }))
    send({ type: "berta-live", stores: ["apps"] })
    send({ type: "something-else", stores: ["devices"] })
    send(null)
    send({ type: "berta-live" }) // no stores
    h.fire()
    expect(h.counts.apps.invalidate).toBe(1)
    expect(h.counts.devices.invalidate).toBe(0)
    detach()
    send({ type: "berta-live", stores: ["me"] })
    h.fire()
    expect(h.counts.me.invalidate).toBe(0)
})

test("a push this tab caused is ignored; others, and messages without a tab, are handled", () => {
    const h = harness()
    const live = createLive(h.stores, h.timers)
    const sw = new EventTarget()
    attachServiceWorker(live, sw, "mine1234")
    const send = (data: object) => sw.dispatchEvent(Object.assign(new Event("message"), { data: { type: "berta-live", ...data } }))
    send({ stores: ["apps"], tab: "mine1234" })
    send({ stores: ["devices"], tab: "other567" })
    send({ stores: ["me"] })
    h.fire()
    expect(h.counts.apps.invalidate).toBe(0)
    expect(h.counts.devices.invalidate).toBe(1)
    expect(h.counts.me.invalidate).toBe(1)
})

/** A document and window that only dispatch events. */
const page = (visibilityState: "visible" | "hidden") => {
    const doc = Object.assign(new EventTarget(), { visibilityState }) as unknown as Document & { visibilityState: string }
    return { doc, win: new EventTarget() }
}

test("becoming visible invalidates every store", () => {
    const h = harness()
    const { doc, win } = page("hidden")
    const detach = attachVisibility(h.stores, doc, win)
    doc.dispatchEvent(new Event("visibilitychange"))
    expect(h.counts.contacts.invalidate).toBe(0) // still hidden
    ;(doc as { visibilityState: string }).visibilityState = "visible"
    doc.dispatchEvent(new Event("visibilitychange"))
    for (const n of STORE_NAMES) expect(h.counts[n].invalidate).toBe(1)
    detach()
    doc.dispatchEvent(new Event("visibilitychange"))
    expect(h.counts.contacts.invalidate).toBe(1)
})

test("coming back online invalidates every store", () => {
    const h = harness()
    const { doc, win } = page("visible")
    const detach = attachVisibility(h.stores, doc, win)
    win.dispatchEvent(new Event("online"))
    for (const n of STORE_NAMES) expect(h.counts[n].invalidate).toBe(1)
    detach()
    win.dispatchEvent(new Event("online"))
    expect(h.counts.contacts.invalidate).toBe(1)
})

test("without push, every 5 minutes while visible everything is invalidated", () => {
    const h = harness()
    const { doc } = page("visible")
    let tick = () => {}
    let ms = 0
    let cleared = false
    let receiving = false
    const detach = attachPoll(h.stores, { receiving: () => receiving, doc, setEvery: (fn, every) => ((tick = fn), (ms = every), 7), clearEvery: (t) => void (cleared = t === 7) })
    expect(ms).toBe(300_000)
    tick()
    for (const n of STORE_NAMES) expect(h.counts[n].invalidate).toBe(1)
    receiving = true
    tick()
    expect(h.counts.contacts.invalidate).toBe(1)
    receiving = false
    ;(doc as { visibilityState: string }).visibilityState = "hidden"
    tick()
    expect(h.counts.contacts.invalidate).toBe(1)
    detach()
    expect(cleared).toBe(true)
})

test("push counts as on only with a token and permission, and a throwing storage means off", () => {
    expect(receivingLive({ token: () => "t", permission: () => "granted" })).toBe(true)
    expect(receivingLive({ token: () => null, permission: () => "granted" })).toBe(false)
    expect(receivingLive({ token: () => "t", permission: () => "denied" })).toBe(false)
    const blocked = () => {
        throw new Error("blocked")
    }
    expect(receivingLive({ token: blocked, permission: () => "granted" })).toBe(false)
    expect(receivingLive()).toBe(false) // no browser here
})

// The server may have the token under another account (someone else signed in here) or not at all: only registering it on
// every load puts it right, though the browser's own token has not changed.
test("an unchanged token is registered again", async () => {
    const sent: string[] = []
    const kept: string[] = []
    await registerToken({ token: async () => "same", register: async (t) => (sent.push(t), true), keep: (t) => void kept.push(t) })
    expect(sent).toEqual(["same"])
    expect(kept).toEqual(["same"])
})

test("a token the server refused is not kept", async () => {
    const kept: string[] = []
    await expect(registerToken({ token: async () => "t", register: async () => false, keep: (t) => void kept.push(t) })).rejects.toThrow("register")
    expect(kept).toEqual([])
})
