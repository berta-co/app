import { expect, setDefaultTimeout, test } from "bun:test";
import { db } from "../db";
import app from "./app";
import { bearerFor, makeSetUpUser as makeUser, makeUser as makeBareUser, timezoneOf } from "./test-util";

setDefaultTimeout(60_000);

const rpc = (token: string, body: unknown, method = "POST") =>
    app.request("/mcp", {
        method,
        headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...(token ? { authorization: `Bearer ${token}` } : {}) },
        ...(method === "POST" ? { body: typeof body === "string" ? body : JSON.stringify(body) } : {}),
    });

const call = async (token: string, name: string, args: unknown = {}) => {
    const res = await rpc(token, { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } });
    expect(res.status).toBe(200);
    return (await res.json()) as any;
};

test("tools/list exposes timezone, contact and template tools", async () => {
    const u = await makeUser();
    const res = await rpc((await bearerFor(u.user_id)), { jsonrpc: "2.0", id: 1, method: "tools/list" });
    expect(res.status).toBe(200);
    const names = ((await res.json()) as any).result.tools.map((t: any) => t.name).sort();
    expect(names).toEqual(
        [
            "add_contact", "add_contacts", "add_device", "add_group", "add_group_schedule", "add_schedule", "add_schedules", "add_template", "create_message_image_upload", "create_template_image_upload", "delete_contact", "delete_feedback", "delete_group", "delete_group_schedule", "delete_schedule", "delete_template", "delete_template_image", "edit_contact", "edit_group_schedule", "edit_schedule", "edit_template", "get_analytics", "get_groups", "get_pairing_status", "get_referral", "get_timezone", "get_usage",
            "list_contacts", "list_devices", "list_group_schedules", "list_groups", "list_schedules", "list_templates", "pair_device", "send_feedback", "send_message", "set_group_schedule_active", "set_schedule_active", "set_template_image", "set_timezone", "vote_feedback",
        ],
    );
});

test("set_timezone / get_timezone act on the token's user only", async () => {
    const a = await makeUser();
    const b = await makeUser();
    const set = await call((await bearerFor(a.user_id)), "set_timezone", { timezone: "Asia/Tokyo" });
    expect(set.result.isError).toBeFalsy();
    expect(await timezoneOf(a.user_id)).toBe("Asia/Tokyo");
    expect(await timezoneOf(b.user_id)).toBe("UTC");
    const got = await call((await bearerFor(a.user_id)), "get_timezone");
    expect(JSON.stringify(got.result)).toContain("Asia/Tokyo");
});

test("set_timezone with an invalid zone is a tool error and changes nothing", async () => {
    const u = await makeUser();
    const res = await call((await bearerFor(u.user_id)), "set_timezone", { timezone: "Mars/Base" });
    expect(res.result.isError).toBe(true);
    expect(await timezoneOf(u.user_id)).toBe("UTC");
});

test("no, unknown or malformed token → 401 pointing at the OAuth metadata", async () => {
    for (const t of [undefined, "x", "a".repeat(43), "%25", "a".repeat(5000)]) {
        const res = await rpc(t as string, { jsonrpc: "2.0", id: 1, method: "tools/list" });
        expect(res.status).toBe(401);
        expect(res.headers.get("www-authenticate")).toContain('resource_metadata="http://localhost/.well-known/oauth-protected-resource"');
    }
});

test("valid token: malformed body and GET give protocol errors, not 500", async () => {
    const u = await makeUser();
    const token = await bearerFor(u.user_id);
    const bad = await rpc(token, "not json");
    expect(bad.status).toBeGreaterThanOrEqual(400);
    expect(bad.status).toBeLessThan(500);
    expect(await bad.text()).not.toContain("at ");
    const get = await rpc(token, undefined, "GET");
    expect(get.status).toBeLessThan(500);
});

test("contacts and templates via MCP are scoped to the token's user", async () => {
    const a = await makeUser();
    const b = await makeUser();
    const c = await call((await bearerFor(a.user_id)), "add_contact", { first_name: "Gilad", phone: "+972 55-885-8766" });
    expect(c.result.isError).toBeFalsy();
    expect(JSON.stringify(c.result)).toContain("972558858766");
    expect((await call((await bearerFor(a.user_id)), "add_contact", { first_name: "Dup", phone: "972558858766" })).result.isError).toBe(true);
    await call((await bearerFor(a.user_id)), "add_template", { name: "Hi", body: "Hello {{full_name}}!", lang: "en" });
    expect(JSON.stringify((await call((await bearerFor(a.user_id)), "list_templates")).result)).toContain("Hello");
    expect(JSON.stringify((await call((await bearerFor(b.user_id)), "list_contacts")).result)).not.toContain("Gilad");
    expect(JSON.stringify((await call((await bearerFor(b.user_id)), "list_templates")).result)).not.toContain("Hello");
});

test("send_message queues via MCP and rejects another user's ids", async () => {
    const a = await makeUser();
    const b = await makeUser();
    const device = await db.insertInto("devices").values({ user_id: a.user_id, name: "d", phone_number: "972500000000", paired: true }).returning("device_id").executeTakeFirstOrThrow();
    const contact = await db.insertInto("contacts").values({ user_id: a.user_id, first_name: "Dana", last_name: "Levi", phone: "972501234567" }).returning("contact_id").executeTakeFirstOrThrow();
    const template = await db.insertInto("templates").values({ user_id: a.user_id, name: "t", body: "Hi {{full_name}}!", lang: "en" }).returning("template_id").executeTakeFirstOrThrow();
    void template;
    const ids = { ...device, ...contact, message: "Hi Dana Levi!" };
    const ok = await call((await bearerFor(a.user_id)), "send_message", ids);
    expect(ok.result.isError).toBeFalsy();
    expect(JSON.stringify(ok.result)).toContain("Hi Dana Levi!");
    expect((await call((await bearerFor(b.user_id)), "send_message", ids)).result.isError).toBe(true);
});

test("send_message with an image via MCP: upload URL, then image_id", async () => {
    const sharp = (await import("sharp")).default;
    const { memorySpace, setSpace } = await import("./media");
    setSpace(memorySpace());
    try {
        const u = await makeUser();
        const token = await bearerFor(u.user_id);
        const device = await db.insertInto("devices").values({ user_id: u.user_id, name: "d", phone_number: "972500000000", paired: true }).returning("device_id").executeTakeFirstOrThrow();
        const contact = await db.insertInto("contacts").values({ user_id: u.user_id, first_name: "Dana", phone: "972501234567" }).returning("contact_id").executeTakeFirstOrThrow();
        const made = await call(token, "create_message_image_upload");
        const { upload_url } = JSON.parse(made.result.content[0].text);
        const png = await sharp({ create: { width: 61, height: 20, channels: 3, background: "#25D366" } }).png().toBuffer();
        const { image_id } = (await (await app.request(new URL(upload_url).pathname, { method: "PUT", body: png })).json()) as { image_id: string };
        const sent = await call(token, "send_message", { ...device, ...contact, message: "caption", image_id });
        expect(sent.result.isError).toBeFalsy();
        expect(JSON.parse(sent.result.content[0].text).image_url).toEndWith(".avif");
        const bad = await call(token, "send_message", { ...device, ...contact, message: "caption", image_id: "nope" });
        expect(bad.result.content[0].text).toContain("upload the image again");
    } finally {
        setSpace(undefined);
    }
});

test("template images via MCP", async () => {
    const sharp = (await import("sharp")).default;
    const { memorySpace, setSpace } = await import("./media");
    const space = memorySpace();
    setSpace(space);
    try {
        const a = await makeUser();
        const b = await makeUser();
        const t = await db.insertInto("templates").values({ user_id: a.user_id, name: "t", body: "hi", lang: "en" }).returning("template_id").executeTakeFirstOrThrow();
        const image_base64 = (await sharp({ create: { width: 20, height: 20, channels: 3, background: "#0a1" } }).png().toBuffer()).toString("base64");
        const ta = await bearerFor(a.user_id);
        expect((await call(await bearerFor(b.user_id), "set_template_image", { ...t, image_base64 })).result.isError).toBe(true);
        expect((await call(ta, "set_template_image", { ...t, image_base64: "bm9wZQ==" })).result.isError).toBe(true);
        const ok = await call(ta, "set_template_image", { ...t, image_base64 });
        expect(ok.result.isError).toBeFalsy();
        expect(space.objects.size).toBe(1);
        expect((await call(ta, "delete_template_image", t)).result.isError).toBeFalsy();
        expect(space.objects.size).toBe(0);
    } finally {
        setSpace(undefined);
    }
});

test("add_contacts via MCP", async () => {
    const u = await makeUser();
    const res = await call(await bearerFor(u.user_id), "add_contacts", { contacts: [{ first_name: "A", phone: "+972 54-111-2222" }, { first_name: "B", phone: "972541112222" }] });
    expect(res.result.isError).toBeFalsy();
    const out = JSON.parse(res.result.content[0].text);
    expect(out.created).toHaveLength(1);
    expect(out.duplicates).toEqual([{ index: 1, phone: "972541112222" }]);
});

test("list_devices explains how to pair when there is none, and links unpaired devices", async () => {
    const u = await makeBareUser();
    const token = await bearerFor(u.user_id);
    const empty = JSON.parse((await call(token, "list_devices")).result.content[0].text);
    expect(empty.devices).toEqual([]);
    expect(empty.hint).toContain("http://localhost/dash#setup");
    expect(empty.hint).toContain("add_device");
    await db.insertInto("devices").values([{ user_id: u.user_id, name: "new", paired: false }, { user_id: u.user_id, name: "ok", paired: true }]).execute();
    const rows = JSON.parse((await call(token, "list_devices")).result.content[0].text);
    expect(rows.map((d: any) => [d.name, d.pair_url])).toEqual([["new", `http://localhost/dash?pair=${rows[0].device_id}#setup`], ["ok", null]]);
});

test("template results link to the templates tab", async () => {
    const u = await makeUser();
    const token = await bearerFor(u.user_id);
    const added = JSON.parse((await call(token, "add_template", { name: "Hi", body: "Hello", lang: "en" })).result.content[0].text);
    expect(added.url).toBe("http://localhost/dash#templates");
    const rows = JSON.parse((await call(token, "list_templates")).result.content[0].text);
    expect(rows[0].url).toBe("http://localhost/dash#templates");
});

test("feedback tools: send, vote, delete (no listing), and the 10 limit is a tool error", async () => {
    const u = await makeUser();
    const t = await bearerFor(u.user_id);
    const sent = await call(t, "send_feedback", { body: "agents can talk too", type: "question" });
    expect(sent.result.isError).toBeFalsy();
    const { feedback_id } = JSON.parse(sent.result.content[0].text);
    expect(await db.selectFrom("feedback").select("type").where("feedback_id", "=", feedback_id).executeTakeFirstOrThrow()).toEqual({ type: 2 });
    const voted = JSON.parse((await call(t, "vote_feedback", { feedback_id })).result.content[0].text);
    expect(voted).toMatchObject({ votes: 1, voted: true });
    expect(JSON.parse((await call(t, "vote_feedback", { feedback_id, vote: false })).result.content[0].text)).toMatchObject({ votes: 0, voted: false });
    expect((await call(t, "delete_feedback", { feedback_id })).result.isError).toBeFalsy();
    expect((await call(t, "delete_feedback", { feedback_id })).result.isError).toBe(true);
    for (let i = 0; i < 10; i++) await call(t, "send_feedback", { body: `f${i}` });
    const over = await call(t, "send_feedback", { body: "too many" });
    expect(over.result.isError).toBe(true);
    expect(await db.selectFrom("feedback").select("feedback_id").where("user_id", "=", u.user_id).execute()).toHaveLength(10);
});

// Every tool declares all three hints, so clients know what to confirm:
// destructive = deletes, overwrites, cancels or causes sends; open world = reaches people outside the user's own account.
test("every tool declares explicit readOnly / destructive / openWorld hints that match what it does", async () => {
    const u = await makeUser();
    const res = await rpc(await bearerFor(u.user_id), { jsonrpc: "2.0", id: 1, method: "tools/list" });
    const tools = ((await res.json()) as any).result.tools as { name: string; annotations: Record<string, unknown> }[];
    const read = ["get_timezone", "list_contacts", "list_devices", "list_templates", "list_schedules", "get_usage", "get_analytics", "list_groups", "list_group_schedules", "get_pairing_status", "get_referral"];
    const additive = ["get_groups", "add_group", "add_contact", "add_contacts", "add_template", "send_feedback", "create_message_image_upload", "add_device"];
    const openWorld = ["pair_device", "send_feedback", "vote_feedback", "delete_feedback", "send_message", "add_schedule", "add_schedules", "edit_schedule", "set_schedule_active", "add_group_schedule", "edit_group_schedule", "set_group_schedule_active"];
    for (const t of tools) {
        const readOnly = read.includes(t.name);
        expect(t.annotations, t.name).toMatchObject({ readOnlyHint: readOnly, destructiveHint: !readOnly && !additive.includes(t.name), openWorldHint: openWorld.includes(t.name) });
    }
});
