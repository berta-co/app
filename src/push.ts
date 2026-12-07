// Live dashboard updates: data-only FCM messages (HTTP v1, service-account JWT, plain fetch) tell a user's open
// dashboards to refresh. Fire-and-forget: notifyUser never rejects, and does nothing without FCM_SERVICE_ACCOUNT.
import { db } from "../db";
import { noteChanged } from "./changes";
import type { StoreName } from "./store-names";

type ServiceAccount = { project_id: string; client_email: string; private_key: string; token_uri?: string };

let doFetch: typeof fetch = fetch;
let cached: { token: string; expires: number; key: string } | null = null;
let signingKey: { pem: string; key: CryptoKey } | null = null;

/** Test hook: inject a fetch (null restores the real one). Also drops the cached access token. */
export function setFcm(f: typeof fetch | null): void {
    doFetch = f ?? fetch;
    cached = null;
}

let spy: ((userId: number, stores: StoreName[]) => void) | null = null;
/** Test hook: observe every notifyUser call (before the config check). */
export const setPushSpy = (f: typeof spy): void => void (spy = f)

const b64url = (b: ArrayBuffer | string) => Buffer.from(typeof b === "string" ? b : new Uint8Array(b)).toString("base64url");

async function importKey(pem: string): Promise<CryptoKey> {
    if (signingKey?.pem === pem) return signingKey.key;
    const der = Buffer.from(pem.replace(/-----[^-]+-----|\s/g, ""), "base64");
    const key = await crypto.subtle.importKey("pkcs8", der, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
    signingKey = { pem, key };
    return key;
}

async function accessToken(sa: ServiceAccount): Promise<string> {
    const id = sa.client_email;
    if (cached && cached.key === id && cached.expires > Date.now() + 60_000) return cached.token;
    const uri = sa.token_uri ?? "https://oauth2.googleapis.com/token";
    const iat = Math.floor(Date.now() / 1000);
    const claims = { iss: sa.client_email, scope: "https://www.googleapis.com/auth/firebase.messaging", aud: uri, iat, exp: iat + 3600 };
    const unsigned = `${b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }))}.${b64url(JSON.stringify(claims))}`;
    const sig = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", await importKey(sa.private_key), new TextEncoder().encode(unsigned));
    const res = await doFetch(uri, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: `${unsigned}.${b64url(sig)}` }),
        signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) throw new Error(`FCM auth ${res.status}`);
    const j = (await res.json()) as { access_token: string; expires_in: number };
    cached = { token: j.access_token, expires: Date.now() + j.expires_in * 1000, key: id };
    return j.access_token;
}

/** Pushes on their way, for `flushPush`. */
const pending = new Set<Promise<void>>();

/** Resolves when every push sent so far has gone out (or failed): a job must wait before it exits. */
export const flushPush = async (): Promise<void> => void (await Promise.allSettled([...pending]));

/** Tells the user's open dashboards which stores changed: one data-only message per token, whatever the number of stores. */
export function notifyUser(userId: number, stores: StoreName | StoreName[]): Promise<void> {
    const sending: Promise<void> = push(userId, stores).finally(() => pending.delete(sending));
    pending.add(sending);
    return sending;
}

async function push(userId: number, stores: StoreName | StoreName[]): Promise<void> {
    try {
        const names = [...new Set(Array.isArray(stores) ? stores : [stores])]
        const tab = noteChanged(userId, names); // first: the response is built before anything here is awaited
        spy?.(userId, names)
        const raw = process.env.FCM_SERVICE_ACCOUNT;
        if (!raw) return;
        const tokens = await db.selectFrom("push_tokens").select("token").where("user_id", "=", userId).execute();
        if (!tokens.length) return;
        const sa = JSON.parse(raw) as ServiceAccount;
        const bearer = await accessToken(sa);
        const url = `https://fcm.googleapis.com/v1/projects/${sa.project_id}/messages:send`;
        await Promise.all(
            tokens.map(async ({ token }) => {
                try {
                    const res = await doFetch(url, {
                        method: "POST",
                        headers: { authorization: `Bearer ${bearer}`, "content-type": "application/json" },
                        body: JSON.stringify({ message: { token, data: { stores: names.join(","), ...(tab ? { tab } : {}) } } }),
                        signal: AbortSignal.timeout(5000),
                    });
                    if (res.ok) return;
                    const text = await res.text();
                    if (res.status === 404 && text.includes("UNREGISTERED")) await db.deleteFrom("push_tokens").where("token", "=", token).where("user_id", "=", userId).execute();
                    else console.error(`FCM send ${res.status}: ${text.slice(0, 200)}`);
                } catch (e) {
                    console.error("FCM send failed", e);
                }
            }),
        );
    } catch (e) {
        console.error("notifyUser failed", e);
    }
}
