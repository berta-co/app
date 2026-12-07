import { afterAll, beforeAll, expect, setDefaultTimeout, test } from "bun:test";
import { db } from "../db";
import { notifyUser, setFcm, setPushSpy } from "./push";
import { makeUser, quietConsole } from "./test-util";

// What the expected failures here log is kept out of the test output.
quietConsole();

setDefaultTimeout(60_000);

const pem = async () => {
    const kp = await crypto.subtle.generateKey({ name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["sign", "verify"]);
    const b64 = Buffer.from(await crypto.subtle.exportKey("pkcs8", kp.privateKey)).toString("base64");
    return `-----BEGIN PRIVATE KEY-----\n${b64.match(/.{1,64}/g)!.join("\n")}\n-----END PRIVATE KEY-----\n`;
};

type Call = { url: string; body: string };
const fake = (respond: (url: string, body: string) => Response | Promise<Response> = () => new Response("{}")) => {
    const calls: Call[] = [];
    const f = (async (url: string | URL | Request, init?: RequestInit) => {
        const u = String(url);
        const body = String(init?.body ?? "");
        calls.push({ url: u, body });
        if (u.includes("oauth2")) return new Response(JSON.stringify({ access_token: "at", expires_in: 3600 }));
        return respond(u, body);
    }) as typeof fetch;
    return { f, calls, sends: () => calls.filter((c) => c.url.includes("messages:send")) };
};

const addToken = (user_id: number, token: string) => db.insertInto("push_tokens").values({ token, user_id }).execute();
const tokensOf = async (user_id: number) => (await db.selectFrom("push_tokens").select("token").where("user_id", "=", user_id).orderBy("token").execute()).map((r) => r.token);

const saved = process.env.FCM_SERVICE_ACCOUNT;
beforeAll(async () => {
    process.env.FCM_SERVICE_ACCOUNT = JSON.stringify({ project_id: "proj-x", client_email: "svc@proj-x.iam.gserviceaccount.com", private_key: await pem(), token_uri: "https://oauth2.example/token" });
});
afterAll(() => {
    if (saved === undefined) delete process.env.FCM_SERVICE_ACCOUNT;
    else process.env.FCM_SERVICE_ACCOUNT = saved;
    setFcm(null);
});

test("no FCM_SERVICE_ACCOUNT, or no tokens → no network call", async () => {
    const u = await makeUser();
    const none = fake();
    setFcm(none.f);
    await notifyUser(u.user_id, "schedules"); // configured but the user has no tokens
    expect(none.calls).toEqual([]);
    await addToken(u.user_id, `t-${crypto.randomUUID()}`);
    const key = process.env.FCM_SERVICE_ACCOUNT;
    delete process.env.FCM_SERVICE_ACCOUNT;
    await notifyUser(u.user_id, "schedules");
    process.env.FCM_SERVICE_ACCOUNT = key;
    expect(none.calls).toEqual([]);
});

test("one OAuth exchange (cached), then one data-only send per token", async () => {
    const u = await makeUser();
    const [t1, t2] = [`a-${crypto.randomUUID()}`, `b-${crypto.randomUUID()}`].sort();
    await addToken(u.user_id, t1!);
    await addToken(u.user_id, t2!);
    const fc = fake();
    setFcm(fc.f);
    await notifyUser(u.user_id, ["contacts", "schedules"]);
    await notifyUser(u.user_id, "devices");
    expect(fc.calls.filter((c) => c.url.includes("oauth2")).length).toBe(1);
    const sends = fc.sends();
    expect(sends.length).toBe(4);
    expect(sends.every((s) => s.url === "https://fcm.googleapis.com/v1/projects/proj-x/messages:send")).toBe(true);
    const first = sends.slice(0, 2).map((s) => JSON.parse(s.body)).sort((a, b) => a.message.token.localeCompare(b.message.token));
    expect(first).toEqual([{ message: { token: t1, data: { stores: "contacts,schedules" } } }, { message: { token: t2, data: { stores: "contacts,schedules" } } }]);
});

test("UNREGISTERED deletes only that token", async () => {
    const u = await makeUser();
    const dead = `dead-${crypto.randomUUID()}`;
    const live = `live-${crypto.randomUUID()}`;
    await addToken(u.user_id, dead);
    await addToken(u.user_id, live);
    const fc = fake((_, body) => (JSON.parse(body).message.token === dead ? new Response(JSON.stringify({ error: { status: "NOT_FOUND", details: [{ errorCode: "UNREGISTERED" }] } }), { status: 404 }) : new Response("{}")));
    setFcm(fc.f);
    await notifyUser(u.user_id, "schedules");
    expect(await tokensOf(u.user_id)).toEqual([live]);
});

test("a failing FCM never throws or deletes tokens", async () => {
    const u = await makeUser();
    const t = `t-${crypto.randomUUID()}`;
    await addToken(u.user_id, t);
    setFcm((async () => {
        throw new Error("network down");
    }) as unknown as typeof fetch);
    await notifyUser(u.user_id, "schedules");
    setFcm(fake(() => new Response("boom", { status: 500 })).f);
    await notifyUser(u.user_id, "schedules");
    expect(await tokensOf(u.user_id)).toEqual([t]);
});

test("a single name still works, repeats are merged, and the spy sees the list", async () => {
    const u = await makeUser();
    const t = `t-${crypto.randomUUID()}`;
    await addToken(u.user_id, t);
    const fc = fake();
    setFcm(fc.f);
    const seen: string[][] = [];
    setPushSpy((id, stores) => id === u.user_id && void seen.push(stores));
    await notifyUser(u.user_id, "devices");
    await notifyUser(u.user_id, ["contacts", "contacts", "schedules"]);
    setPushSpy(null);
    // makeUser's own free-credits ping may still be in flight when the token is added, so ignore it.
    const sent = fc.sends().map((s) => JSON.parse(s.body).message.data).filter((d) => d.stores !== "credits,credit_packs");
    expect(sent).toEqual([{ stores: "devices" }, { stores: "contacts,schedules" }]);
    expect(seen).toEqual([["devices"], ["contacts", "schedules"]]);
});
