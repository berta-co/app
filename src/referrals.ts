// Refer a friend: a user who already sent a message has a link (`/r/<token>`); a friend who signs up through it and pairs a
// first device earns the user REFERRAL_CREDITS. Unlimited friends. The worker calls `rewardReferral` when a device pairs,
// so nothing here may reach an email sender (worker/imports.test.ts).
//
// The token is stateless (the user id and a short HMAC, like the opt-out link) and never expires. Visiting it only sets the
// `ref` cookie (docs/cookies.md); the referral is recorded when that browser creates a new account, and only if the referrer
// has sent a message by then. A friend can't refer themselves: the account is new, and a WhatsApp number pairs once.
import { createHmac, timingSafeEqual } from "node:crypto"
import { sql } from "kysely"
import { CreditSource, db } from "../db"
import { afterGift, recordGift } from "./credit-grants"
import { REFERRAL_CREDITS, REFERRALS_LISTED } from "./limits"
import { SITE_ORIGIN } from "./origin"

export const REF_COOKIE = "ref"

const mac = (user_id: number) => {
    const s = process.env.COOKIE_SECRET
    if (!s) throw new Error("COOKIE_SECRET is not configured")
    return createHmac("sha256", `referral:${s}`).update(String(user_id)).digest("base64url").slice(0, 10)
}

export const referralToken = (user_id: number) => `${user_id}.${mac(user_id)}`
export const referralUrl = (user_id: number) => `${SITE_ORIGIN}/r/${referralToken(user_id)}`

/** The referrer the token names, or null when it is malformed or forged. */
export function verifyReferralToken(token: string | undefined): number | null {
    const m = /^([1-9]\d{0,9})\.([\w-]{10})$/.exec(token ?? "")
    if (!m) return null
    const user_id = Number(m[1])
    const want = Buffer.from(mac(user_id))
    const got = Buffer.from(m[2]!)
    return user_id <= 2_147_483_647 && timingSafeEqual(want, got) ? user_id : null
}

/** Whether the user has sent a message (which is what lets them refer friends). */
export async function hasSentMessage(userId: number): Promise<boolean> {
    const row = await db.selectFrom("sent").select("run_at_id").where("user_id", "=", userId).where("status", "=", "sent").limit(1).executeTakeFirst()
    return !!row
}

/** A new account that came through a referral link: remembers who referred it. Returns whether it counted. Never throws on a bad token. */
export async function recordReferral(referredId: number, token: string | undefined): Promise<boolean> {
    const referrer = verifyReferralToken(token)
    if (referrer === null || referrer === referredId) return false
    if (!(await db.selectFrom("users").select("user_id").where("user_id", "=", referrer).executeTakeFirst())) return false
    if (!(await hasSentMessage(referrer))) return false
    const res = await db.insertInto("referrals").values({ user_id: referrer, referred_id: referredId }).onConflict((oc) => oc.doNothing()).executeTakeFirst()
    return Number(res.numInsertedOrUpdatedRows ?? 0) > 0
}

/** Called when a device of this user paired: the first time, their referrer gets the credits (once, however many devices pair). */
export async function rewardReferral(referredId: number): Promise<boolean> {
    const referrer = await db.transaction().execute(async (trx) => {
        const row = await trx
            .updateTable("referrals")
            .set({ rewarded_at: new Date() })
            .where("referred_id", "=", referredId)
            .where("rewarded_at", "is", null)
            .returning("user_id")
            .executeTakeFirst()
        if (!row) return null
        await recordGift(trx, row.user_id, REFERRAL_CREDITS, `Referral #${referredId}`, CreditSource.referral)
        return row.user_id
    })
    if (referrer === null) return false
    await afterGift(referrer)
    return true
}

/** `gilad@gmail.com` → `g***@gmail.com`: enough to recognise a friend, not to learn their address. */
export const maskEmail = (email: string) => {
    const at = email.lastIndexOf("@")
    return at < 1 ? "***" : `${email.slice(0, 1)}***${email.slice(at)}`
}

export type ReferralFriend = { friend: string; status: "signed_up" | "paired"; signed_up_at: string; paired_at: string | null }

/** The user's link (only once they have sent a message: `eligible`) and the friends they referred, newest first. */
export async function getReferral(userId: number) {
    const [eligible, earned, counts, rows] = await Promise.all([
        hasSentMessage(userId),
        db.selectFrom("credit_packs").select(sql<string>`coalesce(sum(credits), 0)`.as("n")).where("user_id", "=", userId).where("source", "=", CreditSource.referral).executeTakeFirstOrThrow(),
        db
            .selectFrom("referrals")
            .select((eb) => [eb.fn.countAll().as("total"), eb.fn.count("rewarded_at").as("paired")])
            .where("user_id", "=", userId)
            .executeTakeFirstOrThrow(),
        db
            .selectFrom("referrals as r")
            .innerJoin("users as u", "u.user_id", "r.referred_id")
            .select(["u.email", "r.created_at", "r.rewarded_at"])
            .where("r.user_id", "=", userId)
            .orderBy("r.created_at", "desc")
            .orderBy("r.referred_id", "desc")
            .limit(REFERRALS_LISTED)
            .execute(),
    ])
    const paired = Number(counts.paired)
    return {
        eligible,
        link: eligible ? referralUrl(userId) : null,
        credits_per_friend: REFERRAL_CREDITS,
        signed_up: Number(counts.total),
        paired,
        credits_earned: Number(earned.n),
        friends: rows.map((r): ReferralFriend => ({
            friend: maskEmail(r.email),
            status: r.rewarded_at ? "paired" : "signed_up",
            signed_up_at: new Date(r.created_at).toISOString(),
            paired_at: r.rewarded_at ? new Date(r.rewarded_at).toISOString() : null,
        })),
    }
}
