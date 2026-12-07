// HMAC request signing between the web app / send job and the WA worker (docs/worker.md "Auth: signed requests").
import { createHmac, createHash, randomBytes, timingSafeEqual } from "node:crypto"
import { SIGNATURE_NONCE_TTL_MS, SIGNATURE_WINDOW_S } from "./limits"


/** `WORKER_SECRET` is required in production; dev and tests fall back to a fixed key (the worker port is local there). */
function secrets(): string[] {
    const cur = process.env.WORKER_SECRET
    if (!cur && process.env.NODE_ENV === "production") throw new Error("WORKER_SECRET is not set")
    return [cur ?? "dev-worker-secret", process.env.WORKER_SECRET_PREV].filter((s): s is string => !!s)
}

function mac(secret: string, method: string, pathAndQuery: string, ts: string, nonce: string, body: string): string {
    const bodyHash = createHash("sha256").update(body).digest("hex")
    return createHmac("sha256", secret).update(`v1\n${method}\n${pathAndQuery}\n${ts}\n${nonce}\n${bodyHash}`).digest("hex")
}

/** Headers to send with a request. Signs with the current secret. */
export function signRequest(method: string, pathAndQuery: string, body: string, now = Date.now()): Record<string, string> {
    const ts = String(Math.floor(now / 1000))
    const nonce = randomBytes(16).toString("hex")
    return { "x-wa-timestamp": ts, "x-wa-nonce": nonce, "x-wa-signature": mac(secrets()[0]!, method, pathAndQuery, ts, nonce, body) }
}

/** Worker side: one verifier per process (it remembers nonces to reject replays). */
export function makeVerifier(now: () => number = Date.now) {
    const seen = new Map<string, number>()
    return function verify(req: Request, body: string): boolean {
        const ts = req.headers.get("x-wa-timestamp") ?? ""
        const nonce = req.headers.get("x-wa-nonce") ?? ""
        const sig = req.headers.get("x-wa-signature") ?? ""
        if (!/^\d{1,12}$/.test(ts) || !/^[0-9a-f]{32}$/.test(nonce) || !/^[0-9a-f]{64}$/.test(sig)) return false
        if (Math.abs(now() / 1000 - Number(ts)) > SIGNATURE_WINDOW_S) return false
        const url = new URL(req.url)
        const got = Buffer.from(sig, "hex")
        const ok = secrets().some((s) => timingSafeEqual(Buffer.from(mac(s, req.method, url.pathname + url.search, ts, nonce, body), "hex"), got))
        if (!ok) return false
        for (const [n, exp] of seen) if (exp < now()) seen.delete(n)
        if (seen.has(nonce)) return false
        seen.set(nonce, now() + SIGNATURE_NONCE_TTL_MS)
        return true
    }
}
