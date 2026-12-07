import { afterEach, expect, test } from "bun:test"
import { beat, setHeartbeat } from "./heartbeat"
import { quietConsole } from "./test-util"

// What the expected failures here log is kept out of the test output.
quietConsole()

const url = process.env.HEARTBEAT_URL
afterEach(() => {
    setHeartbeat(null)
    if (url === undefined) delete process.env.HEARTBEAT_URL
    else process.env.HEARTBEAT_URL = url
})
const record = (answer: () => Promise<Response>) => {
    const calls: string[] = []
    setHeartbeat((async (u: string) => (calls.push(u), answer())) as unknown as typeof fetch)
    return calls
}

test("pings the configured URL", async () => {
    process.env.HEARTBEAT_URL = "https://beat.test/abc"
    const calls = record(async () => new Response("OK"))
    await beat()
    expect(calls).toEqual(["https://beat.test/abc"])
})

test("does nothing without a URL", async () => {
    delete process.env.HEARTBEAT_URL
    const calls = record(async () => new Response("OK"))
    await beat()
    expect(calls).toEqual([])
})

test("a ping that fails never throws", async () => {
    process.env.HEARTBEAT_URL = "https://beat.test/abc"
    record(async () => { throw new Error("offline") })
    await expect(beat()).resolves.toBeUndefined()
})
