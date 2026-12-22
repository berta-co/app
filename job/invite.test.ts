import { afterEach, beforeEach, expect, setDefaultTimeout, test } from "bun:test"
import { db } from "../db"
import app from "../src/app"
import type { EmailInput } from "../src/email"
import { inviteToken } from "../src/invite-token"
import { INVITE_CLAIM_MS } from "../src/limits"
import { makeUser, quietConsole } from "../src/test-util"
import { isActive, setMaxActive, waitlistStatus } from "../src/waitlist"
import { invite } from "./invite"

// What the expected failures here log is kept out of the test output.
quietConsole()

setDefaultTimeout(60_000)

let max = 0
beforeEach(async () => void (max = (await waitlistStatus()).max))
const made: number[] = []
afterEach(async () => {
    await setMaxActive(max)
    // Out of the way of the next test: they would be the first in line.
    if (made.length) await db.updateTable("users").set({ activated_at: new Date() }).where("user_id", "in", made.splice(0)).execute()
    await db.updateTable("users").set({ invited_at: null, invite_sent: false }).execute()
})

let age = 0
/** A waiting user older than any other test's, in signup order. */
const waiting = async (lang: "en" | "he" = "en") => {
    const u = await makeUser({ active: false })
    made.push(u.user_id)
    return db.updateTable("users").set({ lang, created_at: new Date(Date.UTC(1990, 0, 1) + age++ * 60_000) }).where("user_id", "=", u.user_id).returning(["user_id", "email"]).executeTakeFirstOrThrow()
}
const room = async (n: number) => setMaxActive((await waitlistStatus()).active + n)
const run = async (now = new Date(), fail: string[] = []) => {
    const sent: EmailInput[] = []
    const r = await invite(now, {
        pauseMs: 0,
        send: async (e) => {
            if (fail.includes(e.to)) throw new Error("mail down")
            sent.push(e)
        },
    })
    return { ...r, sent, to: sent.map((e) => e.to) }
}
const open = (user_id: number, method: "GET" | "POST" = "GET", token = inviteToken(user_id)) => app.request(`/activate/${token}`, { method })

test("as many emails as free spots, earliest signup first, and nobody twice", async () => {
    const [a, b, c] = [await waiting(), await waiting("he"), await waiting()]
    await room(2)
    const first = await run()
    expect(first.to).toEqual([a.email, b.email])
    expect(first.sent[0]!.text).toContain(`https://berta.co/activate/${inviteToken(a.user_id)}`)
    expect(await isActive(a.user_id)).toBe(false)
    expect((await run()).to).toEqual([c.email])
    expect((await run()).to).not.toContain(a.email)
})

test("no free spot, no email", async () => {
    await waiting()
    await room(0)
    expect((await run()).to).toEqual([])
})

test("a failed email is sent by a later run", async () => {
    const a = await waiting()
    await room(1)
    const failed = await run(new Date(), [a.email])
    expect(failed.failed).toEqual([a.user_id])
    expect((await run()).to).toEqual([a.email])
})

test("a claim left by a killed run expires", async () => {
    const a = await waiting()
    await room(1)
    const now = new Date()
    await db.updateTable("users").set({ invited_at: now, invite_sent: false }).where("user_id", "=", a.user_id).execute()
    expect((await run(new Date(now.getTime() + INVITE_CLAIM_MS - 1000))).to).not.toContain(a.email)
    await db.updateTable("users").set({ invited_at: null }).where("user_id", "!=", a.user_id).execute()
    expect((await run(new Date(now.getTime() + INVITE_CLAIM_MS + 1000))).to).toEqual([a.email])
})

test("two runs at once send no more than the free spots", async () => {
    await waiting()
    await waiting()
    await waiting()
    await room(1)
    const [x, y] = await Promise.all([run(), run()])
    expect([...x.to, ...y.to]).toHaveLength(1)
})

test("opening the link changes nothing; confirming activates, once", async () => {
    const a = await waiting("he")
    await room(1)
    const asked = await open(a.user_id)
    expect(asked.status).toBe(200)
    expect(asked.headers.get("cache-control")).toBe("no-store")
    expect(await asked.text()).toContain(`<form`)
    expect(await isActive(a.user_id)).toBe(false)
    const done = await open(a.user_id, "POST")
    expect(done.status).toBe(200)
    expect(await done.text()).toContain("/he/dash")
    expect(await isActive(a.user_id)).toBe(true)
    for (const method of ["GET", "POST"] as const) {
        const again = await open(a.user_id, method)
        expect(again.status).toBe(302)
        expect(again.headers.get("location")).toBe("/he/dash")
    }
})

test("two on the last spot: one gets it, the other is told and invited again", async () => {
    const [a, b] = [await waiting(), await waiting()]
    await room(2)
    await run()
    await room(1)
    const pages = await Promise.all([open(a.user_id, "POST"), open(b.user_id, "POST")])
    const texts = await Promise.all(pages.map((p) => p.text()))
    const active = [await isActive(a.user_id), await isActive(b.user_id)]
    expect(active.filter(Boolean)).toHaveLength(1)
    const loser = active[0] ? b : a
    expect(texts[active[0] ? 1 : 0]).toContain("All spots are taken")
    await room(1)
    expect((await run()).to).toEqual([loser.email])
})

test("a forged token, or a deleted account's, is refused", async () => {
    const a = await waiting()
    await room(1)
    for (const token of ["nonsense", `${a.user_id}.AAAA`, inviteToken(2147483000)]) {
        expect((await open(0, "GET", token)).status).toBe(404)
        expect((await open(0, "POST", token)).status).toBe(404)
    }
    expect(await isActive(a.user_id)).toBe(false)
})

test("an address that bounced lately is passed over, and the spot goes to the next in line", async () => {
    const full = await waiting()
    const next = await waiting()
    await room(1)
    const sent: string[] = []
    const r = await invite(new Date(), { pauseMs: 0, send: async (e) => void sent.push(e.to), bounced: async () => new Set([full.email.toLowerCase()]) })
    expect(r.invited).toEqual([next.user_id])
    expect(sent).toEqual([next.email])
})
