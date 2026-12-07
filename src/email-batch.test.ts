// Bulk sending through Resend's batch API (src/email.ts), against a stubbed fetch.
import { afterEach, beforeEach, expect, test } from "bun:test"
import { sendEmails, type EmailInput } from "./email"
import { EMAIL_BATCH_MAX } from "./limits"

const real = globalThis.fetch
const key = process.env.RESEND_API_KEY
let calls: { url: string; body: unknown }[] = []
beforeEach(() => {
    process.env.RESEND_API_KEY = "re_test_key"
    calls = []
})
afterEach(() => {
    globalThis.fetch = real
    if (key === undefined) delete process.env.RESEND_API_KEY
    else process.env.RESEND_API_KEY = key
})

const mail = (n: number): EmailInput[] => Array.from({ length: n }, (_, i) => ({ to: `u${i}@example.invalid`, subject: `s${i}`, text: "t" }))
const stub = (answer: (url: string, body: any) => Response) => {
    globalThis.fetch = (async (url: string, init: RequestInit) => {
        const body = JSON.parse(String(init.body))
        calls.push({ url, body })
        return answer(url, body)
    }) as unknown as typeof fetch
}
const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status })

test("many emails go in batches of at most 100, one call each, ids in order", async () => {
    let n = 0
    stub((_, body) => json({ data: body.map(() => ({ id: `re_${++n}` })) }))
    const results = await sendEmails(mail(EMAIL_BATCH_MAX + 5), 0)
    expect(calls.map((c) => [c.url, (c.body as unknown[]).length])).toEqual([
        ["https://api.resend.com/emails/batch", EMAIL_BATCH_MAX],
        ["https://api.resend.com/emails/batch", 5],
    ])
    expect((calls[0]!.body as { from: string }[])[0]!.from).toBe("berta.co <noreply@berta.co>")
    expect(results).toHaveLength(EMAIL_BATCH_MAX + 5)
    expect(results[0]).toEqual({ id: "re_1" })
    expect(results[EMAIL_BATCH_MAX + 4]).toEqual({ id: `re_${EMAIL_BATCH_MAX + 5}` })
})

test("a batch Resend refuses is sent again one email at a time, so a bad address fails alone", async () => {
    stub((url, body) => {
        if (url.endsWith("/batch")) return json({ message: "invalid to" }, 422)
        return body.to.startsWith("u1@") ? json({ message: "bad address" }, 422) : json({ id: `re_${body.subject}` })
    })
    const results = await sendEmails(mail(3), 0)
    expect(results).toEqual([{ id: "re_s0" }, { error: "Resend 422: bad address" }, { id: "re_s2" }])
    expect(calls.map((c) => c.url.split("/").pop())).toEqual(["batch", "emails", "emails", "emails"])
})

test("no answer from Resend fails the batch without sending it again (it may have gone out)", async () => {
    globalThis.fetch = (async () => {
        throw new Error("network down")
    }) as unknown as typeof fetch
    expect(await sendEmails(mail(2), 0)).toEqual([{ error: "network down" }, { error: "network down" }])
})

test("nothing to send makes no call; no key is an error for each email", async () => {
    stub(() => json({}))
    expect(await sendEmails([], 0)).toEqual([])
    expect(calls).toEqual([])
    delete process.env.RESEND_API_KEY
    expect(await sendEmails(mail(1), 0)).toEqual([{ error: "RESEND_API_KEY is not set" }])
})
