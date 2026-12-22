// Which addresses bounced lately, read from Resend's list of sent emails.
import { expect, test } from "bun:test"
import { bouncedAddresses } from "./bounces"

const NOW = new Date("2026-12-22T12:00:00Z")
const email = (id: string, to: string, last_event: string, created_at = "2026-12-21 00:05:38.510000+00") => ({ id, to: [to], last_event, created_at })

/** Resend's list, newest first, served in these pages; records the cursor of each call. */
const resend = (...pages: ReturnType<typeof email>[][]) => {
    const asked: (string | null)[] = []
    const get = async (url: string) => {
        asked.push(new URL(url).searchParams.get("after"))
        const i = asked.length - 1
        return Response.json({ data: pages[i] ?? [], has_more: i < pages.length - 1 })
    }
    return { asked, get }
}
const read = (get: (url: string) => Promise<Response>) => bouncedAddresses(NOW, { get, key: "k", pauseMs: 0 })

test("the addresses of bounced emails, lower case, over every page", async () => {
    const { get, asked } = resend([email("a", "Full@x.co", "bounced"), email("b", "ok@x.co", "delivered")], [email("c", "gone@x.co", "bounced")])
    expect(await read(get)).toEqual(new Set(["full@x.co", "gone@x.co"]))
    expect(asked).toEqual([null, "b"])
})

test("a bounce older than the hold no longer counts, and older pages are not read", async () => {
    const { get, asked } = resend([email("a", "new@x.co", "bounced", "2026-11-23 00:00:00+00"), email("b", "old@x.co", "bounced", "2026-11-21 00:00:00+00")], [email("c", "older@x.co", "bounced", "2026-11-01 00:00:00+00")])
    expect(await read(get)).toEqual(new Set(["new@x.co"]))
    expect(asked).toEqual([null])
})

test("a refused request is an error, not an empty list", async () => {
    await expect(read(async () => new Response("no", { status: 429 }))).rejects.toThrow("Resend 429")
})
