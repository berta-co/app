// Short-lived signed tokens. Image uploads: an MCP client asks for an upload URL, then PUTs the raw file bytes to it from a
// shell (`curl -T`), so the model never has to type base64. Fetched WhatsApp groups: only the browser or the client holds
// them until one is added, so what it hands back is signed. Stateless HMAC (domain-separated from the session cookie
// and between the kinds of token).
import { createHmac, timingSafeEqual } from "node:crypto"
import { GROUP_TOKEN_TTL_S, IMAGE_ID_TTL_S, UPLOAD_TTL_S } from "./limits"
import { MEDIA_KEY, mediaKey, type MediaRef } from "./media"

type Claims = { u: number; exp: number; t?: number; m?: string; d?: number; g?: string; n?: string };

const mac = (domain: string, payload: string) => {
    const s = process.env.COOKIE_SECRET
    if (!s) throw new Error("COOKIE_SECRET is not configured")
    return createHmac("sha256", `${domain}:${s}`).update(payload).digest("base64url")
}

function sign(domain: string, claims: Omit<Claims, "exp">, ttl: number, now: number): string {
    const payload = Buffer.from(JSON.stringify({ ...claims, exp: Math.floor(now / 1000) + ttl } satisfies Claims)).toString("base64url")
    return `${payload}.${mac(domain, payload)}`
}

/** The claims of a token of this domain, or null when it is malformed, forged or expired. */
function verify(domain: string, token: string, now: number): Claims | null {
    const [payload, sig, extra] = token.split(".")
    if (!payload || !sig || extra !== undefined) return null
    const want = Buffer.from(mac(domain, payload))
    const got = Buffer.from(sig)
    if (want.length !== got.length || !timingSafeEqual(want, got)) return null
    try {
        const c = JSON.parse(Buffer.from(payload, "base64url").toString()) as Claims
        if (!Number.isSafeInteger(c.u) || !Number.isSafeInteger(c.exp) || c.exp < now / 1000) return null
        return c
    } catch {
        return null
    }
}

const TEMPLATE_UPLOAD = "template-image-upload"
const MESSAGE_UPLOAD = "message-image-upload"
const IMAGE_ID = "message-image"

export const signUpload = (user_id: number, template_id: number, now = Date.now()) => sign(TEMPLATE_UPLOAD, { u: user_id, t: template_id }, UPLOAD_TTL_S, now)

/** The user and template the token was issued for. */
export function verifyUpload(token: string, now = Date.now()): { user_id: number; template_id: number } | null {
    const c = verify(TEMPLATE_UPLOAD, token, now)
    return c && Number.isSafeInteger(c.t) ? { user_id: c.u, template_id: c.t! } : null
}

export const signMessageUpload = (user_id: number, now = Date.now()) => sign(MESSAGE_UPLOAD, { u: user_id }, UPLOAD_TTL_S, now)

export function verifyMessageUpload(token: string, now = Date.now()): { user_id: number } | null {
    const c = verify(MESSAGE_UPLOAD, token, now)
    return c && { user_id: c.u }
}

/** The `image_id` of an uploaded one-time message image: which object it is and who uploaded it. */
export const signImageId = (user_id: number, media: MediaRef, now = Date.now()) => sign(IMAGE_ID, { u: user_id, m: mediaKey(media) }, IMAGE_ID_TTL_S, now)

export function verifyImageId(token: string, now = Date.now()): { user_id: number; media: MediaRef } | null {
    const c = verify(IMAGE_ID, token, now)
    if (!c || typeof c.m !== "string" || !MEDIA_KEY.test(c.m)) return null
    const [hash, type] = c.m.split(".") as [string, MediaRef["type"]]
    return { user_id: c.u, media: { hash, type } }
}

const GROUP = "whatsapp-group"

/** A group as a device fetched it from WhatsApp. */
export type FetchedGroup = { device_id: number; wa_id: string; name: string }

/** The `token` of a fetched group: what add_group stores. */
export const signGroup = (user_id: number, g: FetchedGroup, now = Date.now()) => sign(GROUP, { u: user_id, d: g.device_id, g: g.wa_id, n: g.name }, GROUP_TOKEN_TTL_S, now)

export function verifyGroup(token: string, now = Date.now()): ({ user_id: number } & FetchedGroup) | null {
    const c = verify(GROUP, token, now)
    return c && Number.isSafeInteger(c.d) && typeof c.g === "string" && typeof c.n === "string" ? { user_id: c.u, device_id: c.d!, wa_id: c.g, name: c.n } : null
}
