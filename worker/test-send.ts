// The web app's test messages (a device's, or a template sent to yourself): sent at once, bypassing the queue, so
// nothing is recorded and no credit is used.
import { z } from "zod"
import { TEST_COOLDOWN_MS, TEST_MESSAGE_MAX } from "../src/limits"
import { MEDIA_KEY } from "../src/media"
import { fetchImage, SendError, type SendText } from "./process-run"

const testBody = z.object({
    device_id: z.number().int().positive(),
    to: z.string().regex(/^\d{6,20}$/),
    message: z.string().min(1).max(TEST_MESSAGE_MAX),
    media: z.string().regex(MEDIA_KEY).optional(),
})

const failure = (error: string, status: number) => Response.json({ error }, { status })

/** The body of `/v1/test` (already authenticated) to its answer. One test per device per `TEST_COOLDOWN_MS`; a failed one does not count. */
export function makeTestSend(send: SendText, now: () => number = Date.now) {
    const lastTest = new Map<number, number>()
    return async (body: unknown): Promise<Response> => {
        const parsed = testBody.safeParse(body)
        if (!parsed.success) return failure("bad request", 400)
        const { device_id, to, message, media } = parsed.data
        const at = now()
        if (at - (lastTest.get(device_id) ?? 0) < TEST_COOLDOWN_MS) return failure("too_soon", 429)
        lastTest.set(device_id, at)
        try {
            const image = media === undefined ? undefined : await fetchImage(media)
            await send(device_id, to, message, image)
            return Response.json({ ok: true })
        } catch (e) {
            lastTest.delete(device_id)
            const code = e instanceof SendError ? e.code : "internal"
            if (!(e instanceof SendError)) console.error("test send failed:", e)
            return failure(code, code === "device_unpaired" ? 409 : 502)
        }
    }
}
