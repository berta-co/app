import { expect, test } from "bun:test";
import { TERMS_VERSION } from "./terms";
import { db } from "../db";
import app from "./app";
import { cookieFor, makeUser, trackClient } from "./test-util";

const REDIRECT = "https://claude.example/callback";
const b64 = (b: Uint8Array | ArrayBuffer) => Buffer.from(b as ArrayBuffer).toString("base64url");
const pkce = () => {
    const verifier = b64(crypto.getRandomValues(new Uint8Array(32)));
    return { verifier, challenge: new Bun.CryptoHasher("sha256").update(verifier).digest("base64url") };
};
const json = (path: string, body: unknown) => app.request(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const form = (path: string, body: Record<string, string>, cookie?: string) =>
    app.request(path, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", ...(cookie ? { cookie } : {}) }, body: new URLSearchParams(body) });

const register = async (redirect_uris = [REDIRECT]) => {
    const res = await json("/oauth/register", { client_name: "Claude", redirect_uris });
    const body = (await res.json()) as any;
    if (body.client_id) trackClient(body.client_id);
    return { res, body };
};

const authorizeUrl = (client_id: string, challenge: string, extra: Record<string, string> = {}) =>
    "/oauth/authorize?" + new URLSearchParams({ response_type: "code", client_id, redirect_uri: REDIRECT, code_challenge: challenge, code_challenge_method: "S256", state: "xyz", ...extra });

/** Runs register → consent → code; returns what a client needs to call /oauth/token. */
const approve = async (user_id: number) => {
    const { body: client } = await register();
    const { verifier, challenge } = pkce();
    const consent = await app.request(authorizeUrl(client.client_id, challenge), { headers: { cookie: cookieFor(user_id) } });
    expect(consent.status).toBe(200);
    const allow = await form("/oauth/authorize", { client_id: client.client_id, redirect_uri: REDIRECT, code_challenge: challenge, state: "xyz", decision: "allow" }, cookieFor(user_id));
    expect(allow.status).toBe(303);
    const loc = new URL(allow.headers.get("location")!);
    expect(loc.origin + loc.pathname).toBe(REDIRECT);
    expect(loc.searchParams.get("state")).toBe("xyz");
    return { client_id: client.client_id as string, verifier, code: loc.searchParams.get("code")! };
};

const token = (f: Record<string, string>) => form("/oauth/token", f);
const mcpCall = (access: string) =>
    app.request("/mcp", {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: `Bearer ${access}` },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "get_timezone", arguments: {} } }),
    });

test("metadata documents are served and consistent", async () => {
    const as = (await (await app.request("/.well-known/oauth-authorization-server")).json()) as any;
    expect(as).toMatchObject({ issuer: "http://localhost", code_challenge_methods_supported: ["S256"], token_endpoint_auth_methods_supported: ["none"] });
    expect(as.registration_endpoint).toBe("http://localhost/oauth/register");
    for (const p of ["/.well-known/oauth-protected-resource", "/.well-known/oauth-protected-resource/mcp"]) {
        expect(await (await app.request(p)).json()).toMatchObject({ resource: "http://localhost/mcp", authorization_servers: ["http://localhost"] });
    }
});

test("register: validates redirect URIs and only allows public clients", async () => {
    expect((await register()).res.status).toBe(201);
    expect((await register(["http://localhost:8123/cb"])).res.status).toBe(201);
    for (const bad of [[], ["http://evil.example/cb"], ["javascript:alert(1)"], ["https://a.example/cb#frag"], ["not a url"], Array(11).fill(REDIRECT)]) {
        expect((await register(bad as string[])).res.status).toBe(400);
    }
    expect((await json("/oauth/register", { redirect_uris: [REDIRECT], token_endpoint_auth_method: "client_secret_basic" })).status).toBe(400);
    expect((await app.request("/oauth/register", { method: "POST", body: "nope" })).status).toBe(400);
});

test("authorize: bad client/redirect is an error page (never a redirect); login is required", async () => {
    const { body: client } = await register();
    const { challenge } = pkce();
    const u = await makeUser();
    const cookie = { cookie: cookieFor(u.user_id) };
    for (const url of [authorizeUrl("nope", challenge), authorizeUrl(client.client_id, challenge, { redirect_uri: "https://evil.example/cb" })]) {
        const res = await app.request(url, { headers: cookie });
        expect(res.status).toBe(400);
        expect(res.headers.get("location")).toBeNull();
    }
    const anon = await app.request(authorizeUrl(client.client_id, challenge));
    expect(anon.status).toBe(302);
    expect(anon.headers.get("location")).toStartWith("/login?next=%2Foauth%2Fauthorize%3F");
    // PKCE is mandatory, and the resource indicator must be ours: these go back to the (valid) client as errors.
    for (const [extra, error] of [[{ code_challenge_method: "plain" }, "invalid_request"], [{ resource: "https://other.example/mcp" }, "invalid_target"], [{ response_type: "token" }, "unsupported_response_type"]] as const) {
        const res = await app.request(authorizeUrl(client.client_id, challenge, extra), { headers: cookie });
        expect(res.status).toBe(302);
        const loc = new URL(res.headers.get("location")!);
        expect(loc.searchParams.get("error")).toBe(error);
        expect(loc.searchParams.get("state")).toBe("xyz");
    }
    // The consent screen can't be framed.
    const ok = await app.request(authorizeUrl(client.client_id, challenge), { headers: cookie });
    expect(ok.headers.get("x-frame-options")).toBe("DENY");
    expect(await ok.text()).toContain("wants to manage your berta.co");
});

test("login only returns to the OAuth consent screen (no open redirect)", async () => {
    for (const next of ["https://evil.example", "//evil.example", "/dash", "/oauth/authorize", "/oauth/authorize?a b"]) {
        const res = await app.request(`/login?next=${encodeURIComponent(next)}`);
        expect(res.headers.get("location")).toStartWith("https://accounts.google.com/");
        expect(res.headers.get("set-cookie") ?? "").not.toContain("login_next=");
    }
    const ok = await app.request(`/login?next=${encodeURIComponent("/oauth/authorize?client_id=x")}`);
    expect(ok.headers.get("set-cookie")).toContain("login_next=");
});

test("deny returns access_denied and issues no code", async () => {
    const u = await makeUser();
    const { body: client } = await register();
    const { challenge } = pkce();
    const res = await form("/oauth/authorize", { client_id: client.client_id, redirect_uri: REDIRECT, code_challenge: challenge, state: "s", decision: "deny" }, cookieFor(u.user_id));
    expect(new URL(res.headers.get("location")!).searchParams.get("error")).toBe("access_denied");
    expect((await db.selectFrom("oauth_codes").select("code_hash").where("client_id", "=", client.client_id).execute()).length).toBe(0);
    expect((await form("/oauth/authorize", { client_id: client.client_id, redirect_uri: REDIRECT, code_challenge: challenge, decision: "allow" })).headers.get("location")).toBe("/login");
});

test("full flow: code + PKCE → access token works on /mcp → refresh rotates → disconnect revokes", { timeout: 60000 }, async () => {
    const u = await makeUser();
    await db.updateTable("users").set({ timezone: "Asia/Tokyo" }).where("user_id", "=", u.user_id).execute();
    const { client_id, verifier, code } = await approve(u.user_id);

    // The right exchange works exactly once.
    const res = await token({ grant_type: "authorization_code", code, client_id, redirect_uri: REDIRECT, code_verifier: verifier });
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const t = (await res.json()) as any;
    expect(t).toMatchObject({ token_type: "Bearer", expires_in: 3600 });
    expect(await (await token({ grant_type: "authorization_code", code, client_id, redirect_uri: REDIRECT, code_verifier: verifier })).json()).toMatchObject({ error: "invalid_grant" });

    const call = await mcpCall(t.access_token);
    expect(call.status).toBe(200);
    expect(JSON.stringify(await call.json())).toContain("Asia/Tokyo");

    // Refresh: new pair, old refresh and access token are dead.
    const r = await token({ grant_type: "refresh_token", refresh_token: t.refresh_token, client_id });
    expect(r.status).toBe(200);
    const t2 = (await r.json()) as any;
    expect(t2.access_token).not.toBe(t.access_token);
    expect((await token({ grant_type: "refresh_token", refresh_token: t.refresh_token, client_id })).status).toBe(400);
    expect((await mcpCall(t.access_token)).status).toBe(401);
    expect((await mcpCall(t2.access_token)).status).toBe(200);
    // A refresh token is bound to its client.
    expect((await token({ grant_type: "refresh_token", refresh_token: t2.refresh_token, client_id: "other" })).status).toBe(400);

    // Disconnect from Settings (cookie only) revokes it.
    expect((await app.request(`/dash/apps/${client_id}`, { method: "DELETE" })).headers.get("location")).toBe("/login");
    expect((await mcpCall(t2.access_token)).status).toBe(200);
    const other = await makeUser();
    expect((await app.request(`/dash/apps/${client_id}`, { method: "DELETE", headers: { cookie: cookieFor(other.user_id) } })).status).toBe(404);
    expect((await mcpCall(t2.access_token)).status).toBe(200);
    const rev = await app.request(`/dash/apps/${client_id}`, { method: "DELETE", headers: { cookie: cookieFor(u.user_id) } });
    expect(await rev.json()).toEqual({ deleted: true });
    expect((await mcpCall(t2.access_token)).status).toBe(401);
    expect((await token({ grant_type: "refresh_token", refresh_token: t2.refresh_token, client_id })).status).toBe(400);
});

test("token endpoint rejects bad requests, expired codes and unknown grants", async () => {
    const u = await makeUser();
    const { client_id, verifier, code } = await approve(u.user_id);
    expect((await token({ grant_type: "authorization_code", code, client_id, redirect_uri: "https://evil.example/cb", code_verifier: verifier })).status).toBe(400);
    expect((await token({ grant_type: "authorization_code", code, client_id, redirect_uri: REDIRECT, code_verifier: "short" })).status).toBe(400);
    expect((await token({ grant_type: "authorization_code", code, client_id, redirect_uri: REDIRECT, code_verifier: verifier, resource: "https://other.example/mcp" })).status).toBe(400);
    expect((await token({ grant_type: "password" })).status).toBe(400);
    // A wrong PKCE verifier fails, and burns the code (single use), so the right one can't be tried afterwards.
    const burn = await approve(u.user_id);
    expect((await token({ grant_type: "authorization_code", code: burn.code, client_id: burn.client_id, redirect_uri: REDIRECT, code_verifier: pkce().verifier })).status).toBe(400);
    expect((await token({ grant_type: "authorization_code", code: burn.code, client_id: burn.client_id, redirect_uri: REDIRECT, code_verifier: burn.verifier })).status).toBe(400);
    await db.updateTable("oauth_codes").set({ expires_at: new Date(Date.now() - 1000) }).where("client_id", "=", client_id).execute();
    expect(await (await token({ grant_type: "authorization_code", code, client_id, redirect_uri: REDIRECT, code_verifier: verifier })).json()).toMatchObject({ error: "invalid_grant" });
});

test("connecting an app pings apps (a refresh does not)", { timeout: 60000 }, async () => {
    const { setPushSpy } = await import("./push");
    const u = await makeUser();
    const seen: string[][] = [];
    setPushSpy((_, stores) => void seen.push(stores));
    try {
        const { client_id, verifier, code } = await approve(u.user_id);
        const t = (await (await token({ grant_type: "authorization_code", code, client_id, redirect_uri: REDIRECT, code_verifier: verifier })).json()) as any;
        expect(seen).toEqual([["apps"]]);
        await token({ grant_type: "refresh_token", refresh_token: t.refresh_token, client_id });
        expect(seen).toEqual([["apps"]]);
    } finally {
        setPushSpy(null);
    }
});

/** The consent page of a freshly registered client. The name is whatever the client says; only the address can be trusted. */
const consentPage = async (redirect: string) => {
    const res = await json("/oauth/register", { client_name: "ChatGPT", redirect_uris: [redirect] });
    const { client_id } = (await res.json()) as any;
    trackClient(client_id);
    const u = await makeUser();
    return (await app.request(authorizeUrl(client_id, pkce().challenge, { redirect_uri: redirect }), { headers: { cookie: cookieFor(u.user_id) } })).text();
};

test("consent: shows the host access is sent to, and that the name is unverified", async () => {
    const html = await consentPage("https://login.evil.example:8443/chatgpt.com/callback?next=chatgpt.com");
    expect(html).toContain('<p class="redirect-host">login.evil.example:8443</p>');
    expect(html).toContain("has not verified");
});

test("consent: a lookalike domain is shown in its encoded form", async () => {
    // the first letter is a Cyrillic "с"
    expect(await consentPage("https://сhatgpt.com/cb")).toContain(`<p class="redirect-host">${new URL("https://сhatgpt.com").host}</p>`);
});

test("consent: a loopback redirect is described as an app on this computer", async () => {
    for (const redirect of ["http://localhost:8123/cb", "http://127.0.0.1/cb", "http://[::1]:9/cb"])
        expect(await consentPage(redirect)).toContain('<p class="redirect-host">An app on this computer</p>');
});

test("the consent screen names the terms, and only allowing records their acceptance", async () => {
    const u = await makeUser({ acceptTerms: false });
    const { body: client } = await register();
    const { challenge } = pkce();
    const html = await (await app.request(authorizeUrl(client.client_id, challenge), { headers: { cookie: cookieFor(u.user_id) } })).text();
    expect(html).toContain("By allowing, you agree to the");
    expect(html).toContain('href="/en/terms"');
    expect(html).toContain("not an official WhatsApp product");
    const accepted = () => db.selectFrom("terms_acceptances").select("version").where("user_id", "=", u.user_id).execute();
    const decide = (decision: string) => form("/oauth/authorize", { client_id: client.client_id, redirect_uri: REDIRECT, code_challenge: challenge, decision }, cookieFor(u.user_id));
    await decide("deny");
    expect(await accepted()).toEqual([]);
    await decide("allow");
    await decide("allow");
    expect(await accepted()).toEqual([{ version: TERMS_VERSION }]);
});

test("anonymous client registration is limited per address", async () => {
    const register = () => app.request("/oauth/register", { method: "POST", headers: { "content-type": "application/json", "cf-connecting-ip": "203.0.113.77" }, body: JSON.stringify({ redirect_uris: ["https://example.com/cb"] }) });
    for (let i = 0; i < 60; i++) expect((await register()).status).toBe(201);
    const blocked = await register();
    expect(blocked.status).toBe(429);
    expect(blocked.headers.get("retry-after")).toBe("3600");
    // Another address is not affected.
    const other = await app.request("/oauth/register", { method: "POST", headers: { "content-type": "application/json", "cf-connecting-ip": "203.0.113.78" }, body: JSON.stringify({ redirect_uris: ["https://example.com/cb"] }) });
    expect(other.status).toBe(201);
});
