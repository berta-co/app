import { afterEach, beforeEach, expect, test } from "bun:test"
import { notifyDiscord, reportError, resetDiscord, setDiscord } from "./discord"

const URL_ = "https://discord.test/api/webhooks/1/abc"
let calls: { url: string; body: any }[] = []
const stub = (async (url: string, init: RequestInit) => {
    calls.push({ url, body: JSON.parse(String(init.body)) })
    return new Response(null, { status: 204 })
}) as unknown as typeof fetch
const flush = () => new Promise((r) => setTimeout(r, 20))
const saved = process.env.DISCORD_WEBHOOK_URL

beforeEach(() => {
    calls = []
    process.env.DISCORD_WEBHOOK_URL = URL_
    resetDiscord()
    setDiscord(stub)
})
afterEach(() => {
    setDiscord(null)
    if (saved === undefined) delete process.env.DISCORD_WEBHOOK_URL
    else process.env.DISCORD_WEBHOOK_URL = saved
})

test("posts to the webhook, never allows mentions, text passes through", async () => {
    notifyDiscord("feedback", "@everyone hello <@123>")
    await flush()
    expect(calls).toHaveLength(1)
    expect(calls[0]!.url).toBe(URL_)
    expect(calls[0]!.body.allowed_mentions).toEqual({ parse: [] })
    expect(calls[0]!.body.content).toContain("@everyone hello <@123>")
    expect(calls[0]!.body.content.startsWith("💬")).toBe(true)
})

test("a rejecting fetch and a non-2xx never throw", async () => {
    setDiscord((async () => { throw new Error("boom") }) as unknown as typeof fetch)
    expect(() => notifyDiscord("signup", "x")).not.toThrow()
    setDiscord((async () => new Response("no", { status: 500 })) as unknown as typeof fetch)
    expect(() => notifyDiscord("signup", "y")).not.toThrow()
    await flush()
})

test("same dedupe key sends once", async () => {
    notifyDiscord("feedback", "a", "k")
    notifyDiscord("feedback", "a", "k")
    notifyDiscord("feedback", "b", "other")
    await flush()
    expect(calls).toHaveLength(2)
})

test("errors are capped at 10 per hour", async () => {
    for (let i = 0; i < 12; i++) reportError("api", new Error(`e${i}`))
    await flush()
    expect(calls).toHaveLength(10)
})

test("reportError dedupes the same context+message and prefixes 🚨", async () => {
    reportError("api", new Error("same"))
    reportError("api", new Error("same"))
    reportError("mcp", new Error("same"))
    await flush()
    expect(calls).toHaveLength(2)
    expect(calls[0]!.body.content.startsWith("🚨")).toBe(true)
    expect(calls[0]!.body.content).toContain("api")
})

test("long text is cut to 1800 chars", async () => {
    notifyDiscord("feedback", "x".repeat(5000))
    await flush()
    expect(calls[0]!.body.content.length).toBeLessThanOrEqual(1800)
})

test("no injected fetch under NODE_ENV=test, or no URL: nothing is sent", async () => {
    setDiscord(null)
    const real = globalThis.fetch
    let hit = 0
    globalThis.fetch = (async () => { hit++; return new Response(null, { status: 204 }) }) as unknown as typeof fetch
    try {
        notifyDiscord("signup", "x")
        await flush()
        expect(hit).toBe(0)
        delete process.env.DISCORD_WEBHOOK_URL
        setDiscord(stub)
        notifyDiscord("signup", "y")
        await flush()
        expect(calls).toHaveLength(0)
    } finally {
        globalThis.fetch = real
    }
})
