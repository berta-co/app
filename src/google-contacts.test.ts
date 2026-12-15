import { afterAll, expect, test } from "bun:test";
import { db } from "../db";
import app from "./app";
import { CONTACTS_SCOPE, setGoogleContactsFetch, toContactRow } from "./google-contacts";
import { cookieFor, makeSetUpUser as makeUser } from "./test-util";

afterAll(() => setGoogleContactsFetch(null));

test("toContactRow maps names, canonical phone and gender; skips rows without name or phone", () => {
    expect(toContactRow({ names: [{ givenName: "Dana", familyName: "Levi" }], phoneNumbers: [{ value: "054-123 4567", canonicalForm: "+972541234567" }], genders: [{ value: "female" }] })).toEqual({
        first_name: "Dana",
        last_name: "Levi",
        phone: "+972541234567",
        gender: 2,
    });
    expect(toContactRow({ names: [{ displayName: "Acme Ltd" }], phoneNumbers: [{ value: "+14155550123" }] })).toEqual({ first_name: "Acme Ltd", last_name: "", phone: "+14155550123", gender: null });
    expect(toContactRow({ names: [{ givenName: "No Phone" }] })).toBeNull();
    expect(toContactRow({ phoneNumbers: [{ value: "+14155550123" }] })).toBeNull();
});

test("/login?contacts=1 redirects a logged-in user to Google with only the contacts scope and /login as redirect URI", async () => {
    const u = await makeUser();
    const res = await app.request("/login?contacts=1", { headers: { cookie: cookieFor(u.user_id) }, redirect: "manual" });
    const loc = new URL(res.headers.get("location")!);
    expect(loc.origin + loc.pathname).toBe("https://accounts.google.com/o/oauth2/v2/auth");
    expect(loc.searchParams.get("scope")).toBe(CONTACTS_SCOPE);
    expect(loc.searchParams.get("redirect_uri")).toEndWith("/login");
    expect(res.headers.get("set-cookie")).toContain("login_contacts=1");
    // Logged out: the normal login (no contacts scope).
    const anon = new URL((await app.request("/login?contacts=1", { redirect: "manual" })).headers.get("location")!);
    expect(anon.searchParams.get("scope")).toBe("openid email");
});

test("the callback lists the new contacts to choose from, imports nothing, and skips duplicates and invalid ones", async () => {
    process.env.GOOGLE_CLIENT_SECRET ||= "secret";
    const u = await makeUser();
    setGoogleContactsFetch(async (url) => {
        const s = String(url);
        if (s.includes("oauth2.googleapis.com")) return Response.json({ access_token: "at", scope: CONTACTS_SCOPE });
        return Response.json({
            connections: [
                { names: [{ givenName: "A", familyName: "One" }], phoneNumbers: [{ canonicalForm: "+972541110001" }] },
                { names: [{ givenName: "B" }], phoneNumbers: [{ canonicalForm: "+972541110002" }], genders: [{ value: "male" }] },
                { names: [{ givenName: "Dup" }], phoneNumbers: [{ canonicalForm: "+972541110001" }] },
                { names: [{ givenName: "Bad" }], phoneNumbers: [{ value: "123" }] },
                { names: [{ givenName: "Nophone" }] },
            ],
        });
    });
    const cookie = `${cookieFor(u.user_id)}; login_contacts=1; g_state=s1`;
    const bad = await (await app.request("/login?code=c&state=zzz", { headers: { cookie } })).text();
    expect(bad).toContain('data-status="failed"');
    const back = await app.request("/login?code=c&state=s1", { headers: { cookie }, redirect: "manual" });
    expect(back.status).toBe(303);
    expect(back.headers.get("location")).toBe("/import-contacts");
    const ok = await (await app.request("/import-contacts", { headers: { cookie: cookieFor(u.user_id) } })).text();
    expect(ok).toContain("data-pick");
    expect(ok).not.toContain("pick-all");
    expect(ok).toContain('data-room="50"');
    expect(ok).toContain('data-phone="+972541110001"');
    expect(ok).toContain('data-phone="+972541110002"');
    expect(ok.match(/data-phone=/g)!.length).toBe(2);
    expect(await db.selectFrom("contacts").select("phone").where("user_id", "=", u.user_id).execute()).toEqual([]);
    const denied = await (await app.request("/login?error=access_denied&state=s1", { headers: { cookie } })).text();
    expect(denied).toContain('data-status="denied"');
});

test("a picked batch is added through /api/contacts, with the gender", async () => {
    const u = await makeUser();
    const res = await app.request("/api/contacts", {
        method: "POST",
        headers: { cookie: cookieFor(u.user_id), "content-type": "application/json" },
        body: JSON.stringify({ contacts: [{ first_name: "B", last_name: "", phone: "+972541110002", gender: 1 }] }),
    });
    expect(res.status).toBe(201);
    expect((await db.selectFrom("contacts").select(["first_name", "gender"]).where("user_id", "=", u.user_id).execute())).toEqual([{ first_name: "B", gender: 1 }]);
});

test("login.js announces the import result on the channel", async () => {
    expect(await (await app.request("/login.js")).text()).toContain("contacts-imported");
});

test("the picker script and its page are served", async () => {
    expect(await (await app.request("/import-contacts.js")).text()).toContain("/api/contacts");
});

test("when the new contacts exceed the limit the page still lists them and gives the room, nothing is imported", async () => {
    process.env.GOOGLE_CLIENT_SECRET ||= "secret";
    const u = await makeUser();
    const connections = Array.from({ length: 51 }, (_, i) => ({ names: [{ givenName: `P${i}` }], phoneNumbers: [{ canonicalForm: `+97254${String(2000000 + i)}` }] }));
    setGoogleContactsFetch(async (url) => (String(url).includes("oauth2.googleapis.com") ? Response.json({ access_token: "at", scope: CONTACTS_SCOPE }) : Response.json({ connections })));
    const cookie = `${cookieFor(u.user_id)}; login_contacts=1; g_state=s1`;
    await app.request("/login?code=c&state=s1", { headers: { cookie }, redirect: "manual" });
    const html = await (await app.request("/import-contacts", { headers: { cookie: cookieFor(u.user_id) } })).text();
    expect(html).toContain('data-room="50"');
    expect(html.match(/data-phone=/g)!.length).toBe(51);
    expect(await db.selectFrom("contacts").select("phone").where("user_id", "=", u.user_id).execute()).toEqual([]);
});

test("/import-contacts without a fetched list starts the import again; logged out goes to login", async () => {
    const u = await makeUser();
    const again = await app.request("/import-contacts", { headers: { cookie: cookieFor(u.user_id) }, redirect: "manual" });
    expect(again.headers.get("location")).toBe("/login?contacts=1");
    expect((await app.request("/import-contacts", { redirect: "manual" })).headers.get("location")).toBe("/login");
});
