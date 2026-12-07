// A real server: the body limit is enforced by Bun, before any handler reads the request.
import { afterAll, expect, test } from "bun:test"
import { IMAGE_BASE64_MAX, REQUEST_MAX_BYTES } from "./limits"
import { webServer } from "./web-server"
import { quietConsole } from "./test-util"

// What the expected failures here log is kept out of the test output.
quietConsole()

const server = Bun.serve(webServer(0))
afterAll(() => void server.stop(true))

/** The status of a POST to a public route that reads its whole body; "refused" when the server cut the connection. */
const post = (body: string | ReadableStream): Promise<number | "refused"> =>
    fetch(new URL("/webhooks/dodo", server.url), { method: "POST", body }).then(
        (r): number | "refused" => r.status,
        () => "refused" as const,
    )
const chunked = (bytes: number) => {
    let left = bytes
    return new ReadableStream({
        pull(c) {
            const n = Math.min(left, 65_536)
            left -= n
            if (n) c.enqueue(new Uint8Array(n).fill(97))
            else c.close()
        },
    })
}

test("a body over the limit is refused, with a declared size", async () => {
    expect(await post("a".repeat(REQUEST_MAX_BYTES + 1))).toBe(413)
})

test("a body over the limit is refused, without a declared size", async () => {
    expect([413, "refused"]).toContain(await post(chunked(REQUEST_MAX_BYTES * 3)))
})

test("the largest base64 image request fits", async () => {
    // the handler answers it (no secret or no signature), so it was not cut off
    expect([401, 503] as unknown[]).toContain(await post("a".repeat(IMAGE_BASE64_MAX + 100_000)))
    expect([401, 503] as unknown[]).toContain(await post(chunked(IMAGE_BASE64_MAX + 100_000)))
})
