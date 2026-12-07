import { expect, test } from "bun:test"
import { makeVerifier, signRequest } from "./worker-auth"

const mk = (body: string, headers: Record<string, string>, path = "/v1/enqueue") => new Request(`http://w${path}`, { method: "POST", body, headers })

test("accepts a signed request once, rejects replay", () => {
    const verify = makeVerifier()
    const h = signRequest("POST", "/v1/enqueue", "{}")
    expect(verify(mk("{}", h), "{}")).toBe(true)
    expect(verify(mk("{}", h), "{}")).toBe(false)
})

test("rejects tampered body, wrong path, missing headers, bad secret", () => {
    const verify = makeVerifier()
    expect(verify(mk("{}", signRequest("POST", "/v1/enqueue", "{}")), "{x}")).toBe(false)
    expect(verify(mk("{}", signRequest("POST", "/v1/enqueue", "{}"), "/other"), "{}")).toBe(false)
    expect(verify(mk("{}", {}), "{}")).toBe(false)
    const old = process.env.WORKER_SECRET
    process.env.WORKER_SECRET = "other"
    const h = signRequest("POST", "/v1/enqueue", "{}")
    process.env.WORKER_SECRET = old
    if (old === undefined) delete process.env.WORKER_SECRET
    expect(verify(mk("{}", h), "{}")).toBe(false)
})

test("rejects stale timestamps", () => {
    const h = signRequest("POST", "/v1/enqueue", "{}", Date.now() - 120_000)
    expect(makeVerifier()(mk("{}", h), "{}")).toBe(false)
})

test("accepts the previous secret during rotation", () => {
    process.env.WORKER_SECRET = "old"
    const h = signRequest("POST", "/v1/enqueue", "{}")
    process.env.WORKER_SECRET = "new"
    process.env.WORKER_SECRET_PREV = "old"
    expect(makeVerifier()(mk("{}", h), "{}")).toBe(true)
    delete process.env.WORKER_SECRET
    delete process.env.WORKER_SECRET_PREV
})
