import { expect, test } from "bun:test"
import { parseEnqueue } from "../worker/enqueue"
import type { QueuedRun } from "./runs"
import { enqueue, sendTest, WorkerError } from "./worker-client"

const r: QueuedRun = { run_id: 7, device_id: 1, at: new Date("2030-01-01T00:00:00Z") }

test("posts the wire format, signed, and returns the counts", async () => {
    let got: any
    const server = Bun.serve({ port: 0, fetch: async (q) => ((got = { path: new URL(q.url).pathname, signed: !!q.headers.get("x-wa-signature"), body: await q.json() }), Response.json({ accepted: 1, duplicates: 0 })) })
    // Nothing but the three fields goes out, whatever else the object holds.
    expect(await enqueue([{ ...r, extra: "x" } as QueuedRun], { baseUrl: `http://localhost:${server.port}` })).toEqual({ accepted: 1, duplicates: 0 })
    server.stop(true)
    expect(got).toEqual({ path: "/v1/enqueue", signed: true, body: { messages: [{ run_id: 7, device_id: 1, at: "2030-01-01T00:00:00.000Z" }] } })
    // What the worker makes of it.
    expect(parseEnqueue(got.body)).toEqual({ runs: [r], rejected: [] })
})

test("an empty list makes no request", async () => {
    expect(await enqueue([], { baseUrl: "http://localhost:1" })).toEqual({ accepted: 0, duplicates: 0 })
})

test("a large backlog goes out in chunks the worker accepts, with the counts summed", async () => {
    const sizes: number[] = []
    const server = Bun.serve({ port: 0, fetch: async (q) => (sizes.push(((await q.json()) as any).messages.length), Response.json({ accepted: sizes.at(-1)! - 1, duplicates: 1 })) })
    const many = Array.from({ length: 450 }, (_, i) => ({ ...r, run_id: i + 1 }))
    expect(await enqueue(many, { baseUrl: `http://localhost:${server.port}` })).toEqual({ accepted: 447, duplicates: 3 })
    expect(sizes).toEqual([200, 200, 50])
    server.stop(true)
})

test("a non-200 or unreachable worker throws", async () => {
    const server = Bun.serve({ port: 0, fetch: () => new Response("nope", { status: 501 }) })
    await expect(enqueue([r], { baseUrl: `http://localhost:${server.port}` })).rejects.toThrow("HTTP 501")
    server.stop(true)
    await expect(enqueue([r], { baseUrl: "http://localhost:1" })).rejects.toThrow()
})

test("sendTest posts a signed request and maps worker errors", async () => {
    let got: any
    const server = Bun.serve({ port: 0, fetch: async (q) => ((got = { path: new URL(q.url).pathname, signed: !!q.headers.get("x-wa-signature") }), got.path === "/v1/test" && ((await q.json()) as any).to === "1" ? Response.json({ error: "too_soon" }, { status: 429 }) : Response.json({ ok: true })) })
    const baseUrl = `http://localhost:${server.port}`
    await sendTest({ device_id: 1, to: "972501234567", message: "hi" }, { baseUrl })
    expect(got).toEqual({ path: "/v1/test", signed: true })
    await expect(sendTest({ device_id: 1, to: "1", message: "hi" }, { baseUrl })).rejects.toMatchObject({ code: "too_soon", status: 429 })
    expect(WorkerError).toBeDefined()
    server.stop(true)
})
