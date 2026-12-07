import { afterEach, expect, test } from "bun:test"
import { resetDiscord, setDiscord } from "./discord"
import { runTask } from "./job"
import { quietConsole } from "./test-util"

// What the expected failures here log is kept out of the test output.
quietConsole("error", "log")

const webhook = process.env.DISCORD_WEBHOOK_URL
afterEach(() => {
    setDiscord(null)
    resetDiscord()
    if (webhook === undefined) delete process.env.DISCORD_WEBHOOK_URL
    else process.env.DISCORD_WEBHOOK_URL = webhook
})

test("0 for a task that works", async () => {
    expect(await runTask("ok", async () => ({ n: 1 }))).toBe(0)
})

test("1 for a failing one, and its alert has been delivered when it resolves", async () => {
    const alerts: string[] = []
    process.env.DISCORD_WEBHOOK_URL = "https://discord.invalid/hook"
    resetDiscord()
    setDiscord((async (_: unknown, init: RequestInit) => {
        await Bun.sleep(50)
        alerts.push(JSON.parse(String(init.body)).content)
        return new Response(null, { status: 204 })
    }) as unknown as typeof fetch)
    expect(await runTask("broken", async () => { throw new Error("boom") })).toBe(1)
    expect(alerts.join()).toContain("job broken")
    expect(alerts.join()).toContain("boom")
})
