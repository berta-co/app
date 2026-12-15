// OAuth 2.1 authorization server for the MCP endpoint (MCP authorization spec): dynamic client registration (RFC 7591),
// authorization code + PKCE S256, refresh tokens that rotate, protected-resource / authorization-server metadata
// (RFC 9728 / RFC 8414). Public clients only. Codes and tokens are stored as sha256 hashes.
// The user logs in with the normal Google session cookie; this only adds the consent step.
import { Hono, type Context } from "hono"
import { cors } from "hono/cors"
import { sql } from "kysely"
import { db } from "../db"
import { Layout } from "./layout"
import { origin } from "./origin"
import { rateLimited } from "./rate-limit"
import { clientIp } from "./visitor"
import { notifyUser } from "./push"
import { getSession } from "./session"
import { acceptTerms, rememberTerms } from "./terms"
import { en } from "./i18n/en"
import { OAUTH_ACCESS_TTL_S, OAUTH_CLEANUP_INTERVAL_MS, OAUTH_CLIENT_NAME_MAX, OAUTH_CODE_TTL_MS, OAUTH_REDIRECT_URIS_MAX, OAUTH_REDIRECT_URI_MAX, OAUTH_REGISTER_PER_IP_HOUR, OAUTH_REGISTER_TOTAL_HOUR, OAUTH_REFRESH_TTL_MS } from "./limits"

const sha256 = (v: string) => new Bun.CryptoHasher("sha256").update(v).digest("hex")
const random = () => Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url")
const pkceChallenge = (verifier: string) => new Bun.CryptoHasher("sha256").update(verifier).digest("base64url")

/** Bearer token → user id; null unless it is a live access token. Malformed tokens never reach the DB. */
export const getUserIdFromBearer = async (header: string | undefined): Promise<number | null> => {
    const m = /^Bearer ([A-Za-z0-9_-]{20,128})$/i.exec(header ?? "")
    if (!m) return null
    const row = await db.selectFrom("oauth_tokens").select("user_id").where("access_hash", "=", sha256(m[1]!)).where("access_expires_at", ">", sql<Date>`now()`).executeTakeFirst()
    return row?.user_id ?? null
}

export const resourceUrl = (c: Context) => `${origin(c)}/mcp`
export const metadataUrl = (c: Context) => `${origin(c)}/.well-known/oauth-protected-resource`

// ---------------------------------------------------------------------------
// Discovery metadata (mounted at /.well-known)
// ---------------------------------------------------------------------------
export const wellKnown = new Hono()
wellKnown.use("*", cors({ origin: "*" }))

const resourceMetadata = (c: Context) => ({ resource: resourceUrl(c), authorization_servers: [origin(c)], bearer_methods_supported: ["header"], resource_name: "berta.co" })
wellKnown.get("/oauth-protected-resource", (c) => c.json(resourceMetadata(c)))
wellKnown.get("/oauth-protected-resource/mcp", (c) => c.json(resourceMetadata(c)))
wellKnown.get("/oauth-authorization-server", (c) =>
    c.json({
        issuer: origin(c),
        authorization_endpoint: `${origin(c)}/oauth/authorize`,
        token_endpoint: `${origin(c)}/oauth/token`,
        registration_endpoint: `${origin(c)}/oauth/register`,
        response_types_supported: ["code"],
        grant_types_supported: ["authorization_code", "refresh_token"],
        code_challenge_methods_supported: ["S256"],
        token_endpoint_auth_methods_supported: ["none"],
        authorization_response_iss_parameter_supported: true,
    }),
)

// ---------------------------------------------------------------------------
// /oauth/*
// ---------------------------------------------------------------------------
export const oauth = new Hono()

const oauthError = (c: Context, error: string, description?: string, status: 400 | 401 = 400) =>
    c.json({ error, ...(description ? { error_description: description } : {}) }, status)

/** A Postgres array literal ({"a","b"}); the driver does not bind JS arrays to text[]. */
const pgTextArray = (v: string[]) => `{${v.map((x) => `"${x.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`).join(",")}}`

const isLoopback = (h: string) => h === "localhost" || h === "127.0.0.1" || h === "[::1]"
/** https, or http only for loopback (native clients); no fragments, no userinfo. */
const validRedirectUri = (v: unknown): v is string => {
    if (typeof v !== "string" || v.length > OAUTH_REDIRECT_URI_MAX) return false
    try {
        const u = new URL(v)
        if (u.hash || u.username || u.password) return false
        return u.protocol === "https:" || (u.protocol === "http:" && isLoopback(u.hostname))
    } catch {
        return false
    }
}

/** Display name from an unauthenticated registration: printable characters only (no control or bidi tricks), one line. */
const cleanName = (v: unknown): string => {
    const s = typeof v === "string" ? v.replace(/[\p{C}\p{Zl}\p{Zp}]/gu, " ").replace(/\s+/g, " ").trim().slice(0, OAUTH_CLIENT_NAME_MAX) : ""
    return s || "MCP client"
}

let lastCleanup = 0

oauth.post("/register", cors({ origin: "*" }), async (c) => {
    // Anonymous and cheap to call: limited per address and in all.
    if (rateLimited(`oauth-register:${clientIp(c) ?? "unknown"}`, OAUTH_REGISTER_PER_IP_HOUR, 3600_000) || rateLimited("oauth-register", OAUTH_REGISTER_TOTAL_HOUR, 3600_000)) {
        c.header("retry-after", "3600")
        return c.json({ error: "temporarily_unavailable", error_description: "too many registrations, try again later" }, 429)
    }
    const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null
    const uris = body?.redirect_uris
    if (!Array.isArray(uris) || uris.length < 1 || uris.length > OAUTH_REDIRECT_URIS_MAX || !uris.every(validRedirectUri)) {
        return oauthError(c, "invalid_redirect_uri", `redirect_uris must be 1-${OAUTH_REDIRECT_URIS_MAX} https URLs (http only for localhost)`)
    }
    const method = body?.token_endpoint_auth_method
    if (method !== undefined && method !== "none") return oauthError(c, "invalid_client_metadata", "only public clients (token_endpoint_auth_method none) are supported")
    const name = cleanName(body?.client_name)
    const client_id = random()

    // Housekeeping, at most once a minute: drop expired codes and clients that registered but never completed a flow.
    if (Date.now() - lastCleanup >= OAUTH_CLEANUP_INTERVAL_MS) {
        lastCleanup = Date.now()
        await db.deleteFrom("oauth_codes").where("expires_at", "<", sql<Date>`now()`).execute()
        await db
            .deleteFrom("oauth_clients")
            .where("created_at", "<", sql<Date>`now() - interval '1 day'`)
            .where(({ not, exists, selectFrom }) => not(exists(selectFrom("oauth_tokens").select("token_id").whereRef("oauth_tokens.client_id", "=", "oauth_clients.client_id"))))
            .execute()
    }

    await db.insertInto("oauth_clients").values({ client_id, client_name: name, redirect_uris: sql`${pgTextArray(uris)}::text[]` as unknown as string[] }).execute()
    return c.json(
        { client_id, client_name: name, redirect_uris: uris, grant_types: ["authorization_code", "refresh_token"], response_types: ["code"], token_endpoint_auth_method: "none" },
        201,
    )
})

/** Validates the request's client and redirect_uri. Failures here are shown to the user, never redirected. */
const loadClient = async (client_id: string | undefined, redirect_uri: string | undefined) => {
    if (!client_id || !redirect_uri) return null
    const client = await db.selectFrom("oauth_clients").select(["client_id", "client_name", "redirect_uris"]).where("client_id", "=", client_id).executeTakeFirst()
    return client && client.redirect_uris.includes(redirect_uri) ? client : null
}

const back = (redirect_uri: string, params: Record<string, string>, state: string) => {
    const u = new URL(redirect_uri)
    for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v)
    if (state) u.searchParams.set("state", state)
    return u.toString()
}

const fail = (c: Context, message: string) =>
    c.html(
        <Layout title="Authorization error — berta.co">
            <main class="consent">
                <section class="card">
                    <h1>Can't connect</h1>
                    <p>{message}</p>
                </section>
            </main>
        </Layout>,
        400,
    )
const INVALID = "This app's authorization request is invalid (unknown app or redirect address)."
const CHALLENGE = /^[A-Za-z0-9_-]{43}$/

oauth.get("/authorize", async (c) => {
    const q = c.req.query()
    const client = await loadClient(q.client_id, q.redirect_uri)
    if (!client) return fail(c, INVALID)
    const redirect_uri = q.redirect_uri!
    const state = q.state ?? ""
    if (q.response_type !== "code") return c.redirect(back(redirect_uri, { error: "unsupported_response_type" }, state))
    if (q.code_challenge_method !== "S256" || !q.code_challenge || !CHALLENGE.test(q.code_challenge)) {
        return c.redirect(back(redirect_uri, { error: "invalid_request", error_description: "PKCE with S256 is required" }, state))
    }
    if (q.resource && q.resource !== resourceUrl(c)) return c.redirect(back(redirect_uri, { error: "invalid_target" }, state))

    if (!getSession(c)) {
        const u = new URL(c.req.url)
        return c.redirect(`/login?next=${encodeURIComponent(u.pathname + u.search)}`)
    }

    c.header("Cache-Control", "no-store") // framing is blocked app-wide (secureHeaders in src/app.tsx)
    const hidden = { client_id: client.client_id, redirect_uri, code_challenge: q.code_challenge, state }
    // Anyone can register under any name; where the code goes cannot be faked. `host` is ASCII, so lookalikes show as xn--.
    const target = new URL(redirect_uri)
    return c.html(
        <Layout title="Authorize — berta.co" path="/oauth/authorize">
            <main class="consent">
                <section class="card">
                    <h1>Connect “{client.client_name}”?</h1>
                    <p>Access will be sent to:</p>
                    <p class="redirect-host">{isLoopback(target.hostname) ? "An app on this computer" : target.host}</p>
                    <p class="small">The app chose its own name; berta.co has not verified it. Allow only if you recognise this destination and started the connection yourself.</p>
                    <p>
                        <strong>{client.client_name}</strong> wants to manage your berta.co contacts, templates, schedules and messages on your behalf, including sending WhatsApp messages from your devices.
                    </p>
                    <p class="muted small">You can disconnect it any time in Settings.</p>
                    <p class="small">
                        By allowing, you agree to the <a href="/en/terms" target="_blank" rel="noopener">{en.terms.link}</a>. {en.terms.unofficial}
                    </p>
                    <form method="post" action="/oauth/authorize" class="inline">
                        {Object.entries(hidden).map(([k, v]) => (
                            <input type="hidden" name={k} value={v} />
                        ))}
                        <button type="submit" name="decision" value="deny" class="secondary">Deny</button>
                        <button type="submit" name="decision" value="allow">Allow</button>
                    </form>
                </section>
            </main>
        </Layout>,
    )
})

const strings = (raw: unknown) =>
    Object.fromEntries(Object.entries((raw ?? {}) as Record<string, unknown>).map(([k, v]) => [k, typeof v === "string" ? v : undefined])) as Record<string, string | undefined>

oauth.post("/authorize", async (c) => {
    const session = getSession(c)
    if (!session) return c.redirect("/login")
    const f = strings(await c.req.parseBody())
    const client = await loadClient(f.client_id, f.redirect_uri)
    if (!client) return fail(c, INVALID)
    const redirect_uri = f.redirect_uri!
    const state = f.state ?? ""
    if (f.decision !== "allow") return c.redirect(back(redirect_uri, { error: "access_denied", iss: origin(c) }, state), 303)
    if (!f.code_challenge || !CHALLENGE.test(f.code_challenge)) return fail(c, "Invalid authorization request.")

    const code = random()
    await db
        .insertInto("oauth_codes")
        .values({ code_hash: sha256(code), client_id: client.client_id, user_id: session.user_id, redirect_uri, code_challenge: f.code_challenge, expires_at: new Date(Date.now() + OAUTH_CODE_TTL_MS) })
        .execute()
    // The consent screen says that allowing accepts the terms.
    await acceptTerms(session.user_id)
    rememberTerms(c, session.user_id)
    return c.redirect(back(redirect_uri, { code, iss: origin(c) }, state), 303)
})

const issue = async (c: Context, user_id: number, client_id: string, replaceHash?: string) => {
    const access = random()
    const refresh = random()
    const values = {
        access_hash: sha256(access),
        access_expires_at: new Date(Date.now() + OAUTH_ACCESS_TTL_S * 1000),
        refresh_hash: sha256(refresh),
        refresh_expires_at: new Date(Date.now() + OAUTH_REFRESH_TTL_MS),
    }
    if (replaceHash) {
        // Atomic rotation: only one concurrent use of a refresh token wins.
        const res = await db.updateTable("oauth_tokens").set(values).where("refresh_hash", "=", replaceHash).executeTakeFirst()
        if (Number(res.numUpdatedRows) === 0) return oauthError(c, "invalid_grant")
    } else {
        await db.insertInto("oauth_tokens").values({ user_id, client_id, ...values }).execute()
        void notifyUser(user_id, "apps")
    }
    c.header("Cache-Control", "no-store")
    return c.json({ access_token: access, token_type: "Bearer", expires_in: OAUTH_ACCESS_TTL_S, refresh_token: refresh })
}

oauth.post("/token", cors({ origin: "*" }), async (c) => {
    const ct = c.req.header("content-type") ?? ""
    const f = strings(ct.includes("json") ? await c.req.json().catch(() => ({})) : await c.req.parseBody())
    if (f.resource && f.resource !== resourceUrl(c)) return oauthError(c, "invalid_target")

    if (f.grant_type === "authorization_code") {
        if (!f.code || !f.client_id || !f.redirect_uri || !f.code_verifier || !/^[A-Za-z0-9._~-]{43,128}$/.test(f.code_verifier)) return oauthError(c, "invalid_request")
        // Single use: whoever deletes the row owns the code.
        const row = await db.deleteFrom("oauth_codes").where("code_hash", "=", sha256(f.code)).returningAll().executeTakeFirst()
        if (!row || new Date(row.expires_at).getTime() < Date.now() || row.client_id !== f.client_id || row.redirect_uri !== f.redirect_uri || pkceChallenge(f.code_verifier) !== row.code_challenge) {
            return oauthError(c, "invalid_grant")
        }
        return issue(c, row.user_id, row.client_id)
    }

    if (f.grant_type === "refresh_token") {
        if (!f.refresh_token || !f.client_id || !/^[A-Za-z0-9_-]{20,128}$/.test(f.refresh_token)) return oauthError(c, "invalid_request")
        const hash = sha256(f.refresh_token)
        const row = await db.selectFrom("oauth_tokens").select(["user_id", "client_id"]).where("refresh_hash", "=", hash).where("client_id", "=", f.client_id).where("refresh_expires_at", ">", sql<Date>`now()`).executeTakeFirst()
        if (!row) return oauthError(c, "invalid_grant")
        return issue(c, row.user_id, row.client_id, hash)
    }
    return oauthError(c, "unsupported_grant_type")
})

oauth.options("/*", cors({ origin: "*" }), (c) => c.body(null, 204))
