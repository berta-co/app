import { afterAll, expect, test } from "bun:test";
import { db } from "../db";
import app from "./app";
import { CONTACTS_SCOPE, setGoogleContactsFetch, toContactRow } from "./google-contacts";
import { loadGoogleToken, openToken, sealToken } from "./google-token";
import { cookieFor, makeSetUpUser as makeUser } from "./test-util";

afterAll(() => setGoogleContactsFetch(null));

test("toContactRow maps names and the canonical phone, never a gender; skips rows without name or phone", () => {
    expect(toContactRow({ names: [{ givenName: "Dana", familyName: "Levi" }], phoneNumbers: [{ value: "054-123 4567", canonicalForm: "+972541234567" }], genders: [{ value: "female" }] } as never)).toEqual({
        first_name: "Dana",
        last_name: "Levi",
        phone: "+972541234567",
    });
    expect(toContactRow({ names: [{ displayName: "Acme Ltd" }], phoneNumbers: [{ value: "+14155550123" }] })).toEqual({ first_name: "Acme Ltd", last_name: "", phone: "+14155550123" });
    expect(toContactRow({ names: [{ givenName: "No Phone" }] })).toBeNull();
    expect(toContactRow({ phoneNumbers: [{ value: "+14155550123" }] })).toBeNull();
});

test("a stored token is encrypted and opens only with the right key", () => {
    process.env.COOKIE_SECRET ||= "test-secret";
    const sealed = sealToken("refresh-1");
    expect(sealed).not.toContain("refresh-1");
    expect(openToken(sealed)).toBe("refresh-1");
    expect(openToken(`${sealed.slice(0, -4)}AAAA`)).toBeNull();
});

test("/login?contacts=1 sends a logged-in user to Google for the contacts scope, offline, with /login as redirect URI", async () => {
    const u = await makeUser();
    const res = await app.request("/login?contacts=1", { headers: { cookie: cookieFor(u.user_id) }, redirect: "manual" });
    const loc = new URL(res.headers.get("location")!);
    expect(loc.origin + loc.pathname).toBe("https://accounts.google.com/o/oauth2/v2/auth");
    expect(loc.searchParams.get("scope")).toBe(CONTACTS_SCOPE);
    expect(loc.searchParams.get("access_type")).toBe("offline");
    expect(loc.searchParams.get("redirect_uri")).toEndWith("/login");
    expect(res.headers.get("set-cookie")).toContain("g_cstate=contacts.");
    expect(new URL(res.headers.get("location")!).searchParams.get("state")).toStartWith("contacts.");
    // Logged out: the normal login (no contacts scope).
    const anon = new URL((await app.request("/login?contacts=1", { redirect: "manual" })).headers.get("location")!);
    expect(anon.searchParams.get("scope")).toBe("openid email");
});

const google = (connections: unknown[], token: { refresh_token?: string; scope?: string } = { refresh_token: "rt", scope: CONTACTS_SCOPE }, refreshStatus = 200) =>
    setGoogleContactsFetch(async (url, init) => {
        const s = String(url);
        if (s.includes("oauth2.googleapis.com")) {
            const grant = (init?.body as URLSearchParams).get("grant_type");
            if (grant === "refresh_token") return refreshStatus === 200 ? Response.json({ access_token: "at" }) : Response.json({ error: "invalid_grant" }, { status: refreshStatus });
            return Response.json({ access_token: "at", ...token });
        }
        return Response.json({ connections });
    });

test("the callback keeps the encrypted refresh token and the page tells the other tabs", async () => {
    process.env.GOOGLE_CLIENT_SECRET ||= "secret";
    const u = await makeUser();
    google([]);
    const cookie = `${cookieFor(u.user_id)}; g_cstate=contacts.s1`;
    expect(await (await app.request("/login?code=c&state=contacts.zzz", { headers: { cookie } })).text()).toContain('data-status="failed"');
    const ok = await (await app.request("/login?code=c&state=contacts.s1", { headers: { cookie } })).text();
    expect(ok).toContain("data-contacts-done");
    expect(ok).toContain('data-status="ok"');
    expect(await loadGoogleToken(u.user_id)).toBe("rt");
    const raw = await db.selectFrom("google_tokens").select("refresh_token").where("user_id", "=", u.user_id).executeTakeFirstOrThrow();
    expect(raw.refresh_token).not.toContain("rt");
    expect(await (await app.request("/login?error=access_denied&state=contacts.s1", { headers: { cookie } })).text()).toContain('data-status="denied"');
});

test("an unticked contacts permission keeps nothing", async () => {
    process.env.GOOGLE_CLIENT_SECRET ||= "secret";
    const u = await makeUser();
    google([], { refresh_token: "rt", scope: "openid email" });
    const html = await (await app.request("/login?code=c&state=contacts.s1", { headers: { cookie: `${cookieFor(u.user_id)}; g_cstate=contacts.s1` } })).text();
    expect(html).toContain('data-status="denied"');
    expect(await loadGoogleToken(u.user_id)).toBeNull();
});

test("/import-contacts never redirects: a login button logged out, the allow button without the permission", async () => {
    const u = await makeUser();
    const anon = await app.request("/import-contacts", { redirect: "manual" });
    expect(anon.status).toBe(200);
    expect(await anon.text()).toContain("data-login");
    const res = await app.request("/import-contacts", { headers: { cookie: cookieFor(u.user_id) }, redirect: "manual" });
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain("data-allow");
    expect(html).toContain('href="/login?contacts=1"');
});

test("Google is asked for names and phone numbers only", async () => {
    process.env.GOOGLE_CLIENT_SECRET ||= "secret";
    const u = await makeUser();
    const asked: string[] = [];
    setGoogleContactsFetch(async (url) => {
        if (String(url).includes("oauth2.googleapis.com")) return Response.json({ access_token: "at", refresh_token: "rt", scope: CONTACTS_SCOPE });
        asked.push(new URL(String(url)).searchParams.get("personFields")!);
        return Response.json({ connections: [] });
    });
    await app.request("/login?code=c&state=contacts.s1", { headers: { cookie: `${cookieFor(u.user_id)}; g_cstate=contacts.s1` } });
    await app.request("/import-contacts", { headers: { cookie: cookieFor(u.user_id) } });
    expect(asked).toEqual(["names,phoneNumbers"]);
});

test("with the permission /import-contacts reads the contacts and lists the new ones, importing nothing", async () => {
    process.env.GOOGLE_CLIENT_SECRET ||= "secret";
    const u = await makeUser();
    google([
        { names: [{ givenName: "A", familyName: "One" }], phoneNumbers: [{ canonicalForm: "+972541110001" }] },
        { names: [{ givenName: "B" }], phoneNumbers: [{ canonicalForm: "+972541110002" }], genders: [{ value: "male" }] },
        { names: [{ givenName: "Dup" }], phoneNumbers: [{ canonicalForm: "+972541110001" }] },
        { names: [{ givenName: "Bad" }], phoneNumbers: [{ value: "123" }] },
        { names: [{ givenName: "Nophone" }] },
    ]);
    await app.request("/login?code=c&state=contacts.s1", { headers: { cookie: `${cookieFor(u.user_id)}; g_cstate=contacts.s1` } });
    const html = await (await app.request("/import-contacts", { headers: { cookie: cookieFor(u.user_id) } })).text();
    expect(html).toContain("data-pick");
    expect(html).toContain('data-room="50"');
    expect(html.match(/data-phone=/g)!.length).toBe(2);
    expect(html).not.toContain("pick-all");
    expect(await db.selectFrom("contacts").select("phone").where("user_id", "=", u.user_id).execute()).toEqual([]);
});

test("when Google no longer accepts the token it is dropped and the allow button shows again", async () => {
    process.env.GOOGLE_CLIENT_SECRET ||= "secret";
    const u = await makeUser();
    google([], undefined, 400);
    await app.request("/login?code=c&state=contacts.s1", { headers: { cookie: `${cookieFor(u.user_id)}; g_cstate=contacts.s1` } });
    const html = await (await app.request("/import-contacts", { headers: { cookie: cookieFor(u.user_id) } })).text();
    expect(html).toContain("data-allow");
    expect(await loadGoogleToken(u.user_id)).toBeNull();
});

test("the new contacts can exceed the limit: the page lists them all and gives the room", async () => {
    process.env.GOOGLE_CLIENT_SECRET ||= "secret";
    const u = await makeUser();
    google(Array.from({ length: 51 }, (_, i) => ({ names: [{ givenName: `P${i}` }], phoneNumbers: [{ canonicalForm: `+97254${String(2000000 + i)}` }] })));
    await app.request("/login?code=c&state=contacts.s1", { headers: { cookie: `${cookieFor(u.user_id)}; g_cstate=contacts.s1` } });
    const html = await (await app.request("/import-contacts", { headers: { cookie: cookieFor(u.user_id) } })).text();
    expect(html).toContain('data-room="50"');
    expect(html.match(/data-phone=/g)!.length).toBe(51);
});

test("a picked batch is added through /api/contacts, with the gender", async () => {
    const u = await makeUser();
    const res = await app.request("/api/contacts", {
        method: "POST",
        headers: { cookie: cookieFor(u.user_id), "content-type": "application/json" },
        body: JSON.stringify({ contacts: [{ first_name: "B", last_name: "", phone: "+972541110002", gender: 1 }] }),
    });
    expect(res.status).toBe(201);
    expect(await db.selectFrom("contacts").select(["first_name", "gender"]).where("user_id", "=", u.user_id).execute()).toEqual([{ first_name: "B", gender: 1 }]);
});

test("the scripts are served", async () => {
    expect(await (await app.request("/login.js")).text()).toContain("contacts-allowed");
    expect(await (await app.request("/import-contacts.js")).text()).toContain("/api/contacts");
});

test("a stale import cookie does not take over a normal login (the flow is named by the state)", async () => {
    const start = await app.request("/login", { headers: { cookie: "g_cstate=contacts.old; login_contacts=1" }, redirect: "manual" });
    const state = new URL(start.headers.get("location")!).searchParams.get("state")!;
    expect(state.startsWith("contacts.")).toBe(false);
    // The callback of that login is the login's: with a wrong state it goes home, it is not the import's result page.
    const res = await app.request(`/login?code=c&state=${encodeURIComponent(state)}`, { headers: { cookie: "g_cstate=contacts.old; login_contacts=1" }, redirect: "manual" });
    expect(await res.text()).not.toContain("data-contacts-done");
});
