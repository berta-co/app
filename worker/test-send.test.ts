import { expect, test } from "bun:test"
import { memorySpace, setSpace } from "../src/media"
import { TEST_COOLDOWN_MS } from "../src/limits"
import { SendError, type SendText } from "./process-run"
import { makeTestSend } from "./test-send"
import { quietConsole } from "../src/test-util"

// What the expected failures here log is kept out of the test output.
quietConsole()

const body = { device_id: 1, to: "972501234567", message: "hi" }
const KEY = "abcdefgh12345678.avif"

/** A handler over a fake sender, with a settable clock and a Space holding `KEY`. */
async function using(f: (t: { handle: (b: unknown) => Promise<{ status: number; error?: string }>; calls: unknown[]; space: ReturnType<typeof memorySpace>; clock: { now: number }; fail: { with?: Error } }) => Promise<void>) {
    const space = memorySpace()
    space.objects.set(KEY, { body: new Uint8Array([1, 2, 3]), lastModified: new Date() })
    setSpace(space)
    const calls: unknown[] = []
    const clock = { now: 1_000_000 }
    const fail: { with?: Error } = {}
    const send: SendText = async (d, to, text, image) => {
        if (fail.with) throw fail.with
        calls.push([d, to, text, image && [...image]])
        return "id"
    }
    const handler = makeTestSend(send, () => clock.now)
    const handle = async (b: unknown) => {
        const res = await handler(b)
        return { status: res.status, error: ((await res.json()) as { error?: string }).error }
    }
    try {
        await f({ handle, calls, space, clock, fail })
    } finally {
        setSpace(undefined)
    }
}

test("sends text, and an image from the Space when media is given", () =>
    using(async ({ handle, calls, clock }) => {
        expect((await handle(body)).status).toBe(200)
        clock.now += TEST_COOLDOWN_MS
        expect((await handle({ ...body, media: KEY })).status).toBe(200)
        expect(calls).toEqual([[1, "972501234567", "hi", undefined], [1, "972501234567", "hi", [1, 2, 3]]])
    }))

test("a missing image sends nothing and does not start the cooldown", () =>
    using(async ({ handle, calls, space }) => {
        space.objects.delete(KEY)
        expect(await handle({ ...body, media: KEY })).toEqual({ status: 502, error: "media_missing" })
        expect(calls).toEqual([])
        expect((await handle(body)).status).toBe(200)
    }))

test("an unreachable Space sends nothing and does not start the cooldown", () =>
    using(async ({ handle, calls, space }) => {
        space.get = async () => {
            throw new Error("down")
        }
        expect(await handle({ ...body, media: KEY })).toEqual({ status: 502, error: "media_unavailable" })
        expect(calls).toEqual([])
        expect((await handle(body)).status).toBe(200)
    }))

test("a second test within the cooldown is refused, per device", () =>
    using(async ({ handle, clock }) => {
        expect((await handle(body)).status).toBe(200)
        expect(await handle(body)).toEqual({ status: 429, error: "too_soon" })
        expect((await handle({ ...body, device_id: 2 })).status).toBe(200)
        clock.now += TEST_COOLDOWN_MS
        expect((await handle(body)).status).toBe(200)
    }))

test("send errors map to their code and free the cooldown", () =>
    using(async ({ handle, fail }) => {
        fail.with = new SendError("device_unpaired", "x", false)
        expect(await handle(body)).toEqual({ status: 409, error: "device_unpaired" })
        fail.with = new SendError("send_timeout", "x", false)
        expect(await handle(body)).toEqual({ status: 502, error: "send_timeout" })
        fail.with = new Error("boom")
        expect(await handle(body)).toEqual({ status: 502, error: "internal" })
        delete fail.with
        expect((await handle(body)).status).toBe(200)
    }))

test("a bad body is refused", () =>
    using(async ({ handle, calls }) => {
        for (const bad of [{ ...body, to: "abc" }, { ...body, message: "" }, { ...body, media: "../x" }, null])
            expect(await handle(bad)).toEqual({ status: 400, error: "bad request" })
        expect(calls).toEqual([])
    }))
