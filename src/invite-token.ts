// The activation link of a waitlist invitation (page: src/activate-page.tsx). A stateless signed token naming the user; it
// never expires: it is worth something only while a spot is free.
import { createHmac, timingSafeEqual } from "node:crypto"
import { SITE_ORIGIN } from "./origin"

const mac = (user_id: number) => {
    const s = process.env.COOKIE_SECRET
    if (!s) throw new Error("COOKIE_SECRET is not configured")
    return createHmac("sha256", `activate:${s}`).update(String(user_id)).digest("base64url")
}

export const inviteToken = (user_id: number) => `${user_id}.${mac(user_id)}`

/** The user the token names, or null when it is malformed or forged. */
export function verifyInviteToken(token: string): number | null {
    const m = /^([1-9]\d{0,9})\.([\w-]+)$/.exec(token)
    if (!m) return null
    const user_id = Number(m[1])
    const want = Buffer.from(mac(user_id))
    const got = Buffer.from(m[2]!)
    return want.length === got.length && timingSafeEqual(want, got) ? user_id : null
}

export const inviteUrl = (user_id: number) => `${SITE_ORIGIN}/activate/${inviteToken(user_id)}`
