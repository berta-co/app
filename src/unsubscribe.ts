// The opt-out link of promotional emails (page: src/unsubscribe-page.tsx). A stateless signed token naming the user; it
// never expires, because the link must work however old the email is.
import { createHmac, timingSafeEqual } from "node:crypto"
import { db } from "../db"
import { SITE_ORIGIN } from "./origin"

const mac = (user_id: number) => {
    const s = process.env.COOKIE_SECRET
    if (!s) throw new Error("COOKIE_SECRET is not configured")
    return createHmac("sha256", `unsubscribe:${s}`).update(String(user_id)).digest("base64url")
}

export const unsubscribeToken = (user_id: number) => `${user_id}.${mac(user_id)}`

/** The user the token names, or null when it is malformed or forged. */
export function verifyUnsubscribeToken(token: string): number | null {
    const m = /^([1-9]\d{0,9})\.([\w-]+)$/.exec(token)
    if (!m) return null
    const user_id = Number(m[1])
    const want = Buffer.from(mac(user_id))
    const got = Buffer.from(m[2]!)
    return want.length === got.length && timingSafeEqual(want, got) ? user_id : null
}

export const unsubscribeUrl = (user_id: number) => `${SITE_ORIGIN}/unsubscribe/${unsubscribeToken(user_id)}`

/** Stops the promotional emails. Idempotent: the first time is kept. */
export const unsubscribe = (user_id: number) =>
    db.updateTable("users").set({ email_opt_out_at: new Date() }).where("user_id", "=", user_id).where("email_opt_out_at", "is", null).execute()
