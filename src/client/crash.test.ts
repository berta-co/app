import { expect, test } from "bun:test"
import { createCrashes, isOurThrow, isUnknownFailure } from "./crash"
import { createSyncFetch } from "./sync"

const answer = (status: number, body?: unknown) => new Response(body === undefined ? "<html>" : JSON.stringify(body), { status })

test("a server error the app cannot name is unknown; the ones it words are not", async () => {
    expect(await isUnknownFailure(answer(500, { error: "internal" }))).toBe(true)
    expect(await isUnknownFailure(answer(503))).toBe(true)
    expect(await isUnknownFailure(answer(502, { error: "whatsapp_unavailable" }))).toBe(false)
    for (const status of [200, 400, 401, 404, 409, 429]) expect(await isUnknownFailure(answer(status, { error: "x" }))).toBe(false)
})

test("the response can still be read after it was looked at", async () => {
    const res = answer(500, { error: "internal" })
    await isUnknownFailure(res)
    expect(await res.json()).toEqual({ error: "internal" })
})

test("only the app's own crashes count: not extensions, not a lost connection", () => {
    const origin = "https://berta.co"
    const thrown = (stack: string) => Object.assign(new Error("x"), { stack })
    expect(isOurThrow(thrown(`Error: x\n    at f (${origin}/build/main.js?v=1:1:1)`), origin)).toBe(true)
    expect(isOurThrow(thrown(`f@${origin}/build/main.js:1:1`), origin)).toBe(true)
    expect(isOurThrow(thrown("Error: x\n    at f (chrome-extension://abc/build/x.js:1:1)"), origin)).toBe(false)
    expect(isOurThrow(new TypeError("Failed to fetch"), origin)).toBe(false)
    expect(isOurThrow("a string", origin)).toBe(false)
})

test("the dialog opens on the first unknown error and, once closed, stays closed for this page", () => {
    const crashes = createCrashes()
    const seen: boolean[] = []
    crashes.subscribe((open) => seen.push(open))
    crashes.report()
    crashes.report()
    crashes.dismiss()
    crashes.report()
    expect(seen).toEqual([false, true, false])
})

test("an error before the dialog is drawn is not lost", () => {
    const crashes = createCrashes()
    crashes.report()
    const seen: boolean[] = []
    crashes.subscribe((open) => seen.push(open))
    expect(seen).toEqual([true])
})

test("reads and writes of the dashboard both report a server error", async () => {
    let reported = 0
    const send = createSyncFetch({ stores: () => undefined, fetch: (async () => answer(500, { error: "internal" })) as unknown as typeof fetch, onUnknown: () => reported++ })
    await send("/api/templates")
    await send("/api/template", { method: "POST" })
    await Bun.sleep(0)
    expect(reported).toBe(2)
})
