import { expect, setDefaultTimeout, test } from "bun:test"
import { ZodError } from "zod"
import { db } from "../db"
import { NotFoundError, deleteFeedback, hasUnseenFeedback, listFeedback, markFeedbackSeen, sendFeedback, voteFeedback } from "./api"
import { resetDiscord, setDiscord } from "./discord"
import { LimitError } from "./quota"
import { makeUser } from "./test-util"

setDefaultTimeout(60_000)

const flush = () => new Promise((r) => setTimeout(r, 20))
const capture = () => {
    resetDiscord()
    const sent: string[] = []
    process.env.DISCORD_WEBHOOK_URL = "https://discord.test/hook"
    setDiscord((async (_u: string, init: RequestInit) => {
        sent.push(JSON.parse(String(init.body)).content)
        return new Response(null, { status: 204 })
    }) as unknown as typeof fetch)
    return sent
}
const mine = async (userId: number) => (await listFeedback(userId)).feedback.filter((f) => f.mine)

test("send is listed as mine for the author, not mine for others, with no author info", async () => {
    const a = await makeUser()
    const b = await makeUser()
    const { feedback_id, remaining } = await sendFeedback(a.user_id, { body: "  please add dark mode  " })
    expect(remaining).toBe(9)
    const own = (await listFeedback(a.user_id)).feedback.find((f) => f.feedback_id === feedback_id)!
    expect(own).toMatchObject({ body: "please add dark mode", votes: 0, voted: false, mine: true })
    const other = (await listFeedback(b.user_id)).feedback.find((f) => f.feedback_id === feedback_id)!
    expect(other.mine).toBe(false)
    expect(Object.keys(other).sort()).toEqual(["body", "created_at", "feedback_id", "mine", "type", "voted", "votes"])
    const anon = await listFeedback(null)
    expect(anon.remaining).toBe(0)
    expect(anon.feedback.find((f) => f.feedback_id === feedback_id)).toMatchObject({ mine: false, voted: false })
})

test("body validation: blank and over 2000 chars are rejected", async () => {
    const u = await makeUser()
    expect(sendFeedback(u.user_id, { body: "   " })).rejects.toBeInstanceOf(ZodError)
    expect(sendFeedback(u.user_id, { body: "x".repeat(2001) })).rejects.toBeInstanceOf(ZodError)
    expect(sendFeedback(u.user_id, {})).rejects.toBeInstanceOf(ZodError)
    expect((await mine(u.user_id)).length).toBe(0)
})

test("a feedback has a type, stored as its smallint; without one it is other, an unknown one is rejected", async () => {
    const u = await makeUser()
    const stored = []
    for (const type of ["bug", "feature", "question", "other", undefined] as const) {
        const { feedback_id } = await sendFeedback(u.user_id, { body: `typed ${type}`, type })
        const row = await db.selectFrom("feedback").select("type").where("feedback_id", "=", feedback_id).executeTakeFirstOrThrow()
        const listed = (await mine(u.user_id)).find((f) => f.feedback_id === feedback_id)!
        stored.push([row.type, listed.type])
    }
    expect(stored).toEqual([[0, "bug"], [1, "feature"], [2, "question"], [3, "other"], [3, "other"]])
    expect(sendFeedback(u.user_id, { body: "x", type: "praise" })).rejects.toBeInstanceOf(ZodError)
    expect(sendFeedback(u.user_id, { body: "x", type: 0 })).rejects.toBeInstanceOf(ZodError)
})

test("the list can be filtered by type; the slots left count every type", async () => {
    const u = await makeUser()
    await sendFeedback(u.user_id, { body: "a bug", type: "bug" })
    await sendFeedback(u.user_id, { body: "a wish", type: "feature" })
    const bugs = await listFeedback(u.user_id, "bug")
    expect(bugs.feedback.filter((f) => f.mine).map((f) => f.body)).toEqual(["a bug"])
    expect(bugs.feedback.every((f) => f.type === "bug")).toBe(true)
    expect(bugs.remaining).toBe(8)
})

test("Discord says the type", async () => {
    const sent = capture()
    try {
        const u = await makeUser()
        await sendFeedback(u.user_id, { body: "it broke", type: "bug" })
        await flush()
        expect(sent[0]).toContain(`user #${u.user_id} (bug): it broke`)
    } finally {
        setDiscord(null)
    }
})

test("limit: the 11th fails, deleting frees a slot", async () => {
    const u = await makeUser()
    for (let i = 0; i < 10; i++) await sendFeedback(u.user_id, { body: `f${i}` })
    const err = await sendFeedback(u.user_id, { body: "one too many" }).catch((e) => e)
    expect(err).toBeInstanceOf(LimitError)
    expect(err.resource).toBe("feedback")
    const first = (await mine(u.user_id)).find((f) => f.body === "f0")!
    await deleteFeedback(u.user_id, { feedback_id: first.feedback_id })
    expect((await sendFeedback(u.user_id, { body: "fits now" })).remaining).toBe(0)
})

test("voting is idempotent, own items allowed, missing id is NotFound", async () => {
    const a = await makeUser()
    const b = await makeUser()
    const { feedback_id } = await sendFeedback(a.user_id, { body: "vote me" })
    expect(await voteFeedback(a.user_id, { feedback_id })).toEqual({ feedback_id, votes: 1, voted: true })
    expect(await voteFeedback(a.user_id, { feedback_id, vote: true })).toEqual({ feedback_id, votes: 1, voted: true })
    expect(await voteFeedback(b.user_id, { feedback_id })).toEqual({ feedback_id, votes: 2, voted: true })
    expect((await listFeedback(b.user_id)).feedback.find((f) => f.feedback_id === feedback_id)).toMatchObject({ votes: 2, voted: true })
    expect(await voteFeedback(a.user_id, { feedback_id, vote: false })).toEqual({ feedback_id, votes: 1, voted: false })
    expect(await voteFeedback(a.user_id, { feedback_id, vote: false })).toEqual({ feedback_id, votes: 1, voted: false })
    expect(voteFeedback(a.user_id, { feedback_id: 2147483000 })).rejects.toBeInstanceOf(NotFoundError)
})

test("only the author deletes; votes go with the feedback", async () => {
    const a = await makeUser()
    const b = await makeUser()
    const { feedback_id } = await sendFeedback(a.user_id, { body: "mine" })
    await voteFeedback(b.user_id, { feedback_id })
    expect(deleteFeedback(b.user_id, { feedback_id })).rejects.toBeInstanceOf(NotFoundError)
    expect((await mine(a.user_id)).length).toBe(1)
    expect(await deleteFeedback(a.user_id, { feedback_id })).toEqual({ deleted: true })
    expect(await db.selectFrom("feedback_votes").selectAll().where("feedback_id", "=", feedback_id).execute()).toEqual([])
    expect(deleteFeedback(a.user_id, { feedback_id })).rejects.toBeInstanceOf(NotFoundError)
})

test("sorted by votes, then newest", async () => {
    const a = await makeUser()
    const b = await makeUser()
    const old = await sendFeedback(a.user_id, { body: "old" })
    const popular = await sendFeedback(a.user_id, { body: "popular" })
    const fresh = await sendFeedback(a.user_id, { body: "fresh" })
    await voteFeedback(b.user_id, { feedback_id: popular.feedback_id })
    const ids = (await listFeedback(b.user_id)).feedback.map((f) => f.feedback_id).filter((id) => [old, popular, fresh].some((x) => x.feedback_id === id))
    expect(ids).toEqual([popular.feedback_id, fresh.feedback_id, old.feedback_id])
})

test("unseen: never for the author, true for others until marked seen", async () => {
    const a = await makeUser()
    const b = await makeUser()
    expect(await hasUnseenFeedback(b.user_id)).toBe(false)
    await sendFeedback(a.user_id, { body: "hello" })
    expect(await hasUnseenFeedback(a.user_id)).toBe(false)
    expect(await hasUnseenFeedback(b.user_id)).toBe(true)
    expect(await markFeedbackSeen(b.user_id)).toEqual({ ok: true })
    expect(await hasUnseenFeedback(b.user_id)).toBe(false)
})

test("Discord gets one alert per send (deduped text), none when the limit is hit, no email", async () => {
    const sent = capture()
    try {
        const u = await makeUser()
        for (let i = 0; i < 10; i++) await sendFeedback(u.user_id, { body: `d${i}` })
        await sendFeedback(u.user_id, { body: "d1" }).catch(() => {})
        await flush()
        expect(sent).toHaveLength(10)
        expect(sent[0]).toContain(`user #${u.user_id}`)
        expect(sent[0]).not.toContain("@example.invalid")
        await deleteFeedback(u.user_id, { feedback_id: (await mine(u.user_id))[0]!.feedback_id })
        await sendFeedback(u.user_id, { body: "d1" }) // same text within 10 min: deduped
        await flush()
        expect(sent).toHaveLength(10)
    } finally {
        setDiscord(null)
    }
})
