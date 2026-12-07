import type { Context } from "hono"

/** The canonical public origin (production). */
export const SITE_ORIGIN = "https://berta.co"

/** The public origin: berta.co in production, the request's own origin locally. Also the OAuth issuer. */
export const origin = (c: Context): string => (process.env.NODE_ENV === "production" ? SITE_ORIGIN : new URL(c.req.url).origin)

/** Where to send a browser that opened www.berta.co (a different Origin header would fail the CSRF check), or null. */
export const hostRedirect = (url: URL, env: { NODE_ENV?: string } = process.env): string | null =>
    env.NODE_ENV === "production" && url.hostname === "www.berta.co" ? `${SITE_ORIGIN}${url.pathname}${url.search}` : null

/**
 * CSRF defence for cookie-authenticated, state-changing requests (and the pairing WebSocket), on top of SameSite=Lax.
 * A browser always sends `Origin` on cross-origin POSTs and WebSocket handshakes, so a mismatching one is rejected.
 * Without `Origin`, `Sec-Fetch-Site` decides; with neither (curl, server-to-server, tests) there is no browser to fool.
 */
export const isSameOriginRequest = (headers: { get(name: string): string | null }, expectedOrigin: string): boolean => {
    const o = headers.get("origin")
    if (o !== null) return o === expectedOrigin
    const site = headers.get("sec-fetch-site")
    return site === null || site === "same-origin" || site === "none"
}
