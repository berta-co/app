import { afterEach, expect, test } from "bun:test"
import { Hono } from "hono"
import { hostRedirect, origin } from "./origin"

const prod = { NODE_ENV: "production" }
const NODE_ENV = process.env.NODE_ENV
afterEach(() => (process.env.NODE_ENV = NODE_ENV))

test("origin: berta.co in production whatever the host, request origin locally", async () => {
    const app = new Hono().get("*", (c) => c.text(origin(c)))
    process.env.NODE_ENV = "production"
    expect(await (await app.request("https://berta.co/x")).text()).toBe("https://berta.co")
    expect(await (await app.request("https://other.example/x")).text()).toBe("https://berta.co")
    process.env.NODE_ENV = "test"
    expect(await (await app.request("http://localhost:3000/x")).text()).toBe("http://localhost:3000")
})

test("hostRedirect: only www.berta.co, only in production", () => {
    expect(hostRedirect(new URL("https://www.berta.co/en/dash?a=1"), prod)).toBe("https://berta.co/en/dash?a=1")
    expect(hostRedirect(new URL("https://berta.co/en"), prod)).toBeNull()
    expect(hostRedirect(new URL("https://www.berta.co/"), { NODE_ENV: "test" })).toBeNull()
})
