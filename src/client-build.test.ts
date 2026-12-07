import { expect, test } from "bun:test"
import app from "./app"

test("bun run build:client produces public/build/main.js and the server serves it at /build/main.js", async () => {
    const built = await Bun.$`bun run build:client`.quiet().nothrow()
    expect(built.exitCode).toBe(0)
    expect(await Bun.file("public/build/main.js").exists()).toBe(true)
    const res = await app.request("/build/main.js")
    expect(res.status).toBe(200)
    expect(res.headers.get("content-type")).toMatch(/javascript/)
    expect((await res.text()).length).toBeGreaterThan(0)
}, 60_000)
