// Refer a friend: the link, who counts as referred, the reward (once, on the friend's first pairing) and the listing.
import { expect, setDefaultTimeout, test } from "bun:test"
import { CreditSource, db } from "../db"
import app from "./app"
import { getBalance } from "./quota"
import { REFERRAL_CREDITS } from "./limits"
import { getReferral, hasSentMessage, maskEmail, recordReferral, referralToken, referralUrl, rewardReferral, verifyReferralToken } from "./referrals"
import { cookieFor, makeUser, spendCredits } from "./test-util"

setDefaultTimeout(60_000)

/** A user who can refer friends: they sent a message. */
async function makeReferrer() {
    const u = await makeUser()
    await spendCredits(u.user_id, 1)
    return u
}

const referralOf = (referred_id: number) => db.selectFrom("referrals").selectAll().where("referred_id", "=", referred_id).executeTakeFirst()

test("the token names the referrer and cannot be forged", () => {
    const t = referralToken(7)
    expect(verifyReferralToken(t)).toBe(7)
    expect(verifyReferralToken(t.replace(/^7\./, "8."))).toBeNull()
    expect(verifyReferralToken(`${t}x`)).toBeNull()
    expect(verifyReferralToken("junk")).toBeNull()
    expect(verifyReferralToken(undefined)).toBeNull()
    expect(verifyReferralToken(`99999999999.${t.split(".")[1]}`)).toBeNull()
    expect(referralUrl(7)).toBe(`https://berta.co/r/${t}`)
})

test("the link sets the ref cookie and shows the home page; a forged one sets nothing", async () => {
    const u = await makeReferrer()
    const ok = await app.request(`/r/${referralToken(u.user_id)}`, { headers: { "accept-language": "es" } })
    expect(ok.status).toBe(302)
    expect(ok.headers.get("location")).toBe("/es")
    expect(ok.headers.get("x-robots-tag")).toBe("noindex")
    const cookie = ok.headers.getSetCookie().find((c) => c.startsWith("ref="))!
    expect(cookie).toContain(referralToken(u.user_id))
    expect(cookie).toMatch(/HttpOnly/i)
    expect(cookie).toContain(`Max-Age=${30 * 86400}`)
    const bad = await app.request("/r/1.forgedforged")
    expect(bad.status).toBe(302)
    expect(bad.headers.getSetCookie().some((c) => c.startsWith("ref="))).toBe(false)
})

test("a new account is referred only by a real referrer who has sent a message, and only once", async () => {
    const referrer = await makeReferrer()
    const idle = await makeUser()
    const friend = await makeUser()
    expect(await recordReferral(friend.user_id, referralToken(idle.user_id))).toBe(false) // never sent
    expect(await recordReferral(friend.user_id, "junk")).toBe(false)
    expect(await recordReferral(referrer.user_id, referralToken(referrer.user_id))).toBe(false) // not themselves
    expect(await referralOf(friend.user_id)).toBeUndefined()
    expect(await recordReferral(friend.user_id, referralToken(referrer.user_id))).toBe(true)
    expect(await recordReferral(friend.user_id, referralToken(idle.user_id))).toBe(false) // a friend is referred once
    expect((await referralOf(friend.user_id))!.user_id).toBe(referrer.user_id)
})

test("the referrer gets the credits once, when the friend first pairs, however many devices pair", async () => {
    const referrer = await makeReferrer()
    const friend = await makeUser()
    await recordReferral(friend.user_id, referralToken(referrer.user_id))
    const before = await getBalance(referrer.user_id)
    expect((await getReferral(referrer.user_id)).friends.map((f) => f.status)).toEqual(["signed_up"])
    expect(await rewardReferral(friend.user_id)).toBe(true)
    expect(await rewardReferral(friend.user_id)).toBe(false)
    expect(await getBalance(referrer.user_id)).toBe(before + REFERRAL_CREDITS)
    const pack = await db.selectFrom("credit_packs").selectAll().where("user_id", "=", referrer.user_id).where("source", "=", CreditSource.referral).execute()
    expect(pack.map((p) => p.credits)).toEqual([REFERRAL_CREDITS])
    const r = await getReferral(referrer.user_id)
    expect(r).toMatchObject({ eligible: true, signed_up: 1, paired: 1, credits_earned: REFERRAL_CREDITS })
    expect(r.friends[0]!.status).toBe("paired")
    expect(await rewardReferral(referrer.user_id)).toBe(false) // someone nobody referred
})

test("there is no limit on friends, and they are listed newest first with a masked email", async () => {
    const referrer = await makeReferrer()
    const friends = [await makeUser(), await makeUser(), await makeUser()]
    for (const f of friends) await recordReferral(f.user_id, referralToken(referrer.user_id))
    await rewardReferral(friends[0]!.user_id)
    const r = await getReferral(referrer.user_id)
    expect(r.signed_up).toBe(3)
    expect(r.paired).toBe(1)
    expect(r.friends.length).toBe(3)
    for (const f of r.friends) expect(f.friend).toMatch(/^t\*\*\*@example\.invalid$/)
    expect(r.friends.map((f) => f.status).sort()).toEqual(["paired", "signed_up", "signed_up"])
})

test("a user who has not sent a message gets no link; the API and the dashboard see their own friends only", async () => {
    const idle = await makeUser()
    expect(await hasSentMessage(idle.user_id)).toBe(false)
    const res = await app.request("/api/referral", { headers: { cookie: cookieFor(idle.user_id) } })
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ eligible: false, link: null, friends: [] })
    const referrer = await makeReferrer()
    const mine = await app.request("/api/referral", { headers: { cookie: cookieFor(referrer.user_id) } })
    expect(((await mine.json()) as { link: string }).link).toBe(referralUrl(referrer.user_id))
    expect((await app.request("/api/referral")).status).toBe(401)
})

test("deleting the friend removes the row; the referrer's credits stay", async () => {
    const referrer = await makeReferrer()
    const friend = await makeUser()
    await recordReferral(friend.user_id, referralToken(referrer.user_id))
    await rewardReferral(friend.user_id)
    const balance = await getBalance(referrer.user_id)
    await db.deleteFrom("users").where("user_id", "=", friend.user_id).execute()
    expect((await getReferral(referrer.user_id)).signed_up).toBe(0)
    expect(await getBalance(referrer.user_id)).toBe(balance)
})

test("emails are masked to the first letter and the domain", () => {
    expect(maskEmail("gilad@gmail.com")).toBe("g***@gmail.com")
    expect(maskEmail("nonsense")).toBe("***")
})
