import { sign, unsign } from "cookie-signature"
import type { Context } from "hono"
import { deleteCookie, getCookie, setCookie } from "hono/cookie"
import { SESSION_MAX_AGE_S } from "./limits"

export const SESSION_COOKIE = "session"
const secure = process.env.NODE_ENV === "production"

/** Signs this app's cookies. */
export const cookieSecret = () => {
    const s = process.env.COOKIE_SECRET
    if (!s) throw new Error("COOKIE_SECRET is not configured")
    return s
}

export type Session = { timestamp: number; user_id: number }

const isSession = (v: unknown): v is Session =>
    typeof v === "object" &&
    v !== null &&
    Number.isSafeInteger((v as Session).timestamp) &&
    Number.isSafeInteger((v as Session).user_id)

/** Sets the signed session cookie. It never expires (browser max lifetime; no server-side expiry). */
export const setSession = (c: Context, user_id: number): void => {
    const session: Session = { timestamp: Date.now(), user_id }
    const value = sign(JSON.stringify(session), cookieSecret())
    setCookie(c, SESSION_COOKIE, value, {
        httpOnly: true,
        sameSite: "Lax",
        secure,
        path: "/",
        maxAge: SESSION_MAX_AGE_S,
    })
}

/** Verifies a raw (already URL-decoded) cookie value. Throws if it is missing, forged or malformed. */
export const parseSession = (raw: string | undefined | null) => {
    if (!raw) throw new Error("missing session cookie")
    const json = unsign(raw, cookieSecret())
    if (json === false) throw new Error("invalid session signature")
    const parsed: Session = JSON.parse(json)
    if (!isSession(parsed)) throw new Error("malformed session")
    return parsed
}

/** Like `parseSession`, but returns false instead of throwing. */
export const unsafeParseSession = (raw: string | undefined | null): Session | false => {
    try {
        return parseSession(raw)
    } catch {
        return false
    }
}

/** Returns the verified session, or null if the cookie is missing, forged or malformed. */
export const getSession = (c: Context): Session | null => unsafeParseSession(getCookie(c, SESSION_COOKIE)) || null

export const clearSession = (c: Context): void => {
    deleteCookie(c, SESSION_COOKIE, { path: "/" })
}
