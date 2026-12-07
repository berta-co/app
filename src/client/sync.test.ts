import { expect, test } from "bun:test"
import { STORE_NAMES, TAB_ID_PATTERN, type StoreName } from "../store-names"
import { createStore } from "./store"
import { TAB_ID, createSyncFetch, type SyncStores } from "./sync"

const tick = () => new Promise((r) => setTimeout(r, 0))
const harness = (answer: () => Response | Promise<Response>, reload: (n: StoreName) => Promise<void> = async () => {}) => {
    const counts = Object.fromEntries(STORE_NAMES.map((n) => [n, 0])) as Record<StoreName, number>
    const stores = Object.fromEntries(STORE_NAMES.map((n) => [n, { invalidate: () => (counts[n]++, reload(n)) }])) as SyncStores
    const sent: RequestInit[] = []
    const fake = (async (_: unknown, init?: RequestInit) => (sent.push(init ?? {}), answer())) as typeof fetch
    return { counts, sent, f: createSyncFetch({ stores: () => stores, tabId: "tab12345", fetch: fake }) }
}
const changed = (names: string, status = 200) => () => new Response("{}", { status, headers: { "X-Changed": names } })
const total = (counts: Record<string, number>) => Object.values(counts).reduce((a, b) => a + b, 0)

test("a write sends the tab id and resolves after the changed stores reloaded", async () => {
    let release!: () => void
    const pending = new Promise<void>((r) => (release = r))
    const h = harness(changed("contacts,schedules,nonsense"), (n) => (n === "contacts" ? pending : Promise.resolve()))
    let done = false
    const p = h.f("/api/contact", { method: "POST" }).then((r) => ((done = true), r))
    await tick()
    expect(new Headers(h.sent[0]!.headers).get("X-Tab")).toBe("tab12345")
    expect(done).toBe(false)
    release()
    expect((await p).status).toBe(200)
    expect(h.counts).toMatchObject({ contacts: 1, schedules: 1, devices: 0 })
    expect(total(h.counts)).toBe(2)
})

test("the caller's own headers and body are kept", async () => {
    const h = harness(changed(""))
    await h.f("/api/contact", { method: "PUT", headers: { "content-type": "application/json" }, body: "{}" })
    const headers = new Headers(h.sent[0]!.headers)
    expect(headers.get("content-type")).toBe("application/json")
    expect(headers.get("X-Tab")).toBe("tab12345")
    expect(h.sent[0]!.method).toBe("PUT")
    expect(h.sent[0]!.body).toBe("{}")
})

test("reads pass through: no header, no reload", async () => {
    const h = harness(changed("contacts"))
    await h.f("/api/contacts", { method: "GET" })
    await h.f("/api/contacts")
    expect(new Headers(h.sent[0]!.headers).get("X-Tab")).toBeNull()
    expect(total(h.counts)).toBe(0)
})

test("a 4xx with X-Changed reloads those stores; without it, nothing", async () => {
    const some = harness(changed("schedules", 409))
    expect((await some.f("/api/x", { method: "POST" })).status).toBe(409)
    expect(some.counts.schedules).toBe(1)
    expect(total(some.counts)).toBe(1)
    const none = harness(() => new Response("{}", { status: 400 }))
    await none.f("/api/x", { method: "POST" })
    expect(total(none.counts)).toBe(0)
})

test("a 5xx reloads every store, without waiting for them", async () => {
    const h = harness(() => new Response("", { status: 502 }), () => new Promise<void>(() => {}))
    expect((await h.f("/api/x", { method: "DELETE" })).status).toBe(502)
    for (const n of STORE_NAMES) expect(h.counts[n]).toBe(1)
})

test("a network error reloads every store and rethrows", async () => {
    const h = harness(() => Promise.reject(new Error("offline")))
    await expect(h.f("/api/contact", { method: "POST" })).rejects.toThrow("offline")
    for (const n of STORE_NAMES) expect(h.counts[n]).toBe(1)
})

test("a successful save with a failing reload still resolves with the response", async () => {
    const store = createStore<number>(() => Promise.reject(new Error("offline")), { seed: 0 })
    store.subscribe(() => {})
    const stores = Object.fromEntries(STORE_NAMES.map((n) => [n, store])) as unknown as SyncStores
    const f = createSyncFetch({ stores: () => stores, fetch: (async () => changed("contacts")()) as unknown as typeof fetch })
    expect((await f("/api/contact", { method: "POST" })).status).toBe(200)
    expect(store.get()).toEqual({ data: 0, status: "error", stale: true })
})

test("TAB_ID matches the server's pattern", () => {
    expect(TAB_ID).toMatch(TAB_ID_PATTERN)
    expect(TAB_ID).toHaveLength(16)
})
