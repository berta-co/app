import { expect, setDefaultTimeout, test } from "bun:test";
import { db } from "../db";
import app from "./app";
import { cookieFor, makeSetUpUser as makeUser, makeUser as makeBareUser, spendCredits, timezoneOf } from "./test-util";
import { FREE_CREDITS } from "./limits";
import { seedRun } from "./test-seed";

setDefaultTimeout(60_000);

const put = (body: string, cookie?: string) =>
    app.request("/api/timezone", {
        method: "PUT",
        headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}) },
        body,
    });

test("no or forged cookie → 401", async () => {
    expect((await put('{"timezone":"UTC"}')).status).toBe(401);
    expect((await app.request("/api/timezone")).status).toBe(401);
    expect((await put('{"timezone":"UTC"}', "session=forged.value")).status).toBe(401);
    expect((await app.request("/api/timezone", { headers: { cookie: "session=forged.value" } })).status).toBe(401);
});

test("PUT valid updates, GET reads", async () => {
    const u = await makeUser();
    const res = await put('{"timezone":"Asia/Tokyo"}', cookieFor(u.user_id));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ timezone: "Asia/Tokyo" });
    expect(await timezoneOf(u.user_id)).toBe("Asia/Tokyo");
    const get = await app.request("/api/timezone", { headers: { cookie: cookieFor(u.user_id) } });
    expect(await get.json()).toEqual({ timezone: "Asia/Tokyo" });
});

test("PUT invalid or non-JSON → 400, DB unchanged", async () => {
    const u = await makeUser();
    expect((await put('{"timezone":"Mars/Base"}', cookieFor(u.user_id))).status).toBe(400);
    expect((await put("not json", cookieFor(u.user_id))).status).toBe(400);
    expect(await timezoneOf(u.user_id)).toBe("UTC");
});

test("another user's cookie cannot change my timezone", async () => {
    const a = await makeUser();
    const b = await makeUser();
    await put('{"timezone":"Asia/Tokyo"}', cookieFor(b.user_id));
    expect(await timezoneOf(a.user_id)).toBe("UTC");
});

const call = (method: string, path: string, user_id: number, body?: unknown) =>
    app.request(`/api${path}`, {
        method,
        headers: { "content-type": "application/json", cookie: cookieFor(user_id) },
        body: body === undefined ? undefined : JSON.stringify(body),
    });

test("contacts: unauthenticated → 401", async () => {
    expect((await app.request("/api/contacts")).status).toBe(401);
    expect((await app.request("/api/contact", { method: "POST", body: "{}" })).status).toBe(401);
    expect((await app.request("/api/contact/1", { method: "DELETE" })).status).toBe(401);
});

test("contacts: add, list, edit, delete", async () => {
    const u = await makeUser();
    const add = await call("POST", "/contact", u.user_id, { first_name: " Dana ", last_name: " Levi ", phone: "+972 50-123-4567", gender: 2 });
    expect(add.status).toBe(201);
    const c = (await add.json()) as { contact_id: number };
    expect(c).toMatchObject({ first_name: "Dana", last_name: "Levi", name: "Dana Levi", phone: "972501234567", gender: 2 });

    expect(await (await call("GET", "/contacts", u.user_id)).json()).toEqual([c]);

    const put = await call("PUT", `/contact/${c.contact_id}`, u.user_id, { first_name: "Dana", phone: "972501234567", gender: null });
    expect(put.status).toBe(200);
    expect(await put.json()).toMatchObject({ contact_id: c.contact_id, last_name: "", name: "Dana", gender: null });

    expect((await call("DELETE", `/contact/${c.contact_id}`, u.user_id)).status).toBe(200);
    expect(await (await call("GET", "/contacts", u.user_id)).json()).toEqual([]);
    expect((await call("DELETE", `/contact/${c.contact_id}`, u.user_id)).status).toBe(404);
});

test("contacts: a local phone number without country code explains what to do", async () => {
    const u = await makeUser();
    const res = await call("POST", "/contact", u.user_id, { first_name: "Dana", phone: "054-123-4567" });
    expect(res.status).toBe(400);
    expect(JSON.stringify(await res.json())).toContain("country code");
});

test("contacts: validation and duplicate phone", async () => {
    const u = await makeUser();
    expect((await call("POST", "/contact", u.user_id, { first_name: "", phone: "972501234567" })).status).toBe(400);
    expect((await call("POST", "/contact", u.user_id, { first_name: "A", phone: "abc" })).status).toBe(400);
    expect((await call("POST", "/contact", u.user_id, { first_name: "A", phone: "972501234567", gender: 7 })).status).toBe(400);
    expect((await app.request("/api/contact", { method: "POST", headers: { cookie: cookieFor(u.user_id) }, body: "nope" })).status).toBe(400);
    await call("POST", "/contact", u.user_id, { first_name: "A", phone: "972501234567" });
    expect((await call("POST", "/contact", u.user_id, { first_name: "B", phone: "+972501234567" })).status).toBe(409);
    const b = (await (await call("POST", "/contact", u.user_id, { first_name: "B", phone: "972501234568" })).json()) as { contact_id: number };
    expect((await call("PUT", `/contact/${b.contact_id}`, u.user_id, { first_name: "B", phone: "972501234567" })).status).toBe(409);
});

test("contacts: other users can't see, edit or delete mine; limit → 429", async () => {
    const a = await makeUser();
    const b = await makeUser();
    const c = (await (await call("POST", "/contact", a.user_id, { first_name: "A", phone: "972501234567" })).json()) as { contact_id: number };
    expect(await (await call("GET", "/contacts", b.user_id)).json()).toEqual([]);
    expect((await call("PUT", `/contact/${c.contact_id}`, b.user_id, { first_name: "X", phone: "972509999999" })).status).toBe(404);
    expect((await call("DELETE", `/contact/${c.contact_id}`, b.user_id)).status).toBe(404);
    await db.insertInto("contacts").values(Array.from({ length: 49 }, (_, i) => ({ user_id: b.user_id, first_name: `c${i}`, phone: `1555${String(i).padStart(7, "0")}` }))).execute();
    expect((await call("POST", "/contact", b.user_id, { first_name: "last", phone: "972501111111" })).status).toBe(201);
    expect((await call("POST", "/contact", b.user_id, { first_name: "over", phone: "972502222222" })).status).toBe(429);
});

test("templates: unauthenticated → 401", async () => {
    expect((await app.request("/api/templates")).status).toBe(401);
    expect((await app.request("/api/template", { method: "POST", body: "{}" })).status).toBe(401);
});

test("templates only take the first_name and full_name placeholders", async () => {
    const u = await makeUser();
    for (const body of ["Hi {{name}}", "Hi {{last_name}}", "Hi {{nickname}}"]) {
        const res = await call("POST", "/template", u.user_id, { name: "t", body, lang: "en" });
        expect(res.status).toBe(400);
        expect(JSON.stringify(await res.json())).toContain("{{full_name}}");
    }
    const { template_id } = (await (await call("POST", "/template", u.user_id, { name: "t", body: "Hi {{first_name}} ({{full_name}})", lang: "en" })).json()) as { template_id: number };
    expect((await call("PUT", `/template/${template_id}`, u.user_id, { name: "t", body: "Hi {{last_name}}" })).status).toBe(400);
});

test("templates: add, list, edit, delete, validation", async () => {
    const u = await makeUser();
    const add = await call("POST", "/template", u.user_id, { name: " Birthday ", body: "Happy birthday {{full_name}}!", lang: "en" });
    expect(add.status).toBe(201);
    const t = (await add.json()) as { template_id: number };
    expect(t).toMatchObject({ name: "Birthday", body: "Happy birthday {{full_name}}!" });
    expect(await (await call("GET", "/templates", u.user_id)).json()).toEqual([{ ...t, media: null, image_url: null }]);

    expect((await call("POST", "/template", u.user_id, { name: "", body: "x", lang: "en" })).status).toBe(400);
    expect((await call("POST", "/template", u.user_id, { name: "x", body: "", lang: "en" })).status).toBe(400);

    const put = await call("PUT", `/template/${t.template_id}`, u.user_id, { name: "B", body: "Hi {{full_name}}" });
    expect(await put.json()).toMatchObject({ template_id: t.template_id, name: "B", body: "Hi {{full_name}}" });

    expect((await call("DELETE", `/template/${t.template_id}`, u.user_id)).status).toBe(200);
    expect((await call("DELETE", `/template/${t.template_id}`, u.user_id)).status).toBe(404);
});

test("templates: isolation between users and limit → 429", async () => {
    const a = await makeUser();
    const b = await makeUser();
    const t = (await (await call("POST", "/template", a.user_id, { name: "A", body: "x", lang: "en" })).json()) as { template_id: number };
    expect(await (await call("GET", "/templates", b.user_id)).json()).toEqual([]);
    expect((await call("PUT", `/template/${t.template_id}`, b.user_id, { name: "X", body: "y" })).status).toBe(404);
    expect((await call("DELETE", `/template/${t.template_id}`, b.user_id)).status).toBe(404);
    await db.insertInto("templates").values(Array.from({ length: 5 }, (_, i) => ({ user_id: b.user_id, name: `t${i}`, body: "x", lang: "en" }))).execute();
    expect((await call("POST", "/template", b.user_id, { name: "over", body: "x", lang: "en" })).status).toBe(429);
});

test("contacts: batch add reports created, duplicates and invalid rows", async () => {
    const u = await makeUser();
    await call("POST", "/contact", u.user_id, { first_name: "Old", phone: "+972 52-000-0001" });
    const rows = [
        { first_name: "A", phone: "+972 54-111-2222" },
        { first_name: "A again", phone: "972541112222" },
        { first_name: "Stored", phone: "972520000001" },
        { first_name: "Bad", phone: "123" },
        { first_name: "B", last_name: "Levi", phone: "972541112223", gender: 2 },
    ];
    const res = await call("POST", "/contacts", u.user_id, { contacts: rows });
    expect(res.status).toBe(201);
    const body = (await res.json()) as any;
    expect(body.created.map((c: any) => c.first_name)).toEqual(["A", "B"]);
    expect(body.duplicates).toEqual([{ index: 1, phone: "972541112222" }, { index: 2, phone: "972520000001" }]);
    expect(body.invalid).toEqual([{ index: 3, error: expect.any(String) }]);
    expect((await (await call("GET", "/contacts", u.user_id)).json() as any[]).length).toBe(3);
});

test("contacts: a batch that does not fit the limit inserts nothing and says how many fit", async () => {
    const u = await makeUser();
    await db.insertInto("contacts").values(Array.from({ length: 49 }, (_, i) => ({ user_id: u.user_id, first_name: `c${i}`, phone: `9725000${String(i).padStart(5, "0")}` }))).execute();
    const res = await call("POST", "/contacts", u.user_id, { contacts: [{ first_name: "X", phone: "972541110001" }, { first_name: "Y", phone: "972541110002" }] });
    expect(res.status).toBe(429);
    expect(await res.json()).toMatchObject({ error: "limit", resource: "contacts", limit: 50, remaining: 1 });
    expect((await (await call("GET", "/contacts", u.user_id)).json() as any[]).length).toBe(49);
});

test("contacts: a batch needs 1 to 100 rows", async () => {
    const u = await makeUser();
    expect((await call("POST", "/contacts", u.user_id, { contacts: [] })).status).toBe(400);
    const many = Array.from({ length: 101 }, (_, i) => ({ first_name: "x", phone: `97254${String(i).padStart(7, "0")}` }));
    expect((await call("POST", "/contacts", u.user_id, { contacts: many })).status).toBe(400);
});

test("devices and templates carry dashboard links", async () => {
    const u = await makeBareUser();
    await db.insertInto("devices").values({ user_id: u.user_id, name: "new", paired: false }).execute();
    await db.insertInto("templates").values({ user_id: u.user_id, name: "Hi", body: "Hello", lang: "en" }).execute();
    const [device] = await (await call("GET", "/devices", u.user_id)).json() as any[];
    expect(device.pair_url).toBe(`http://localhost/dash?pair=${device.device_id}#setup`);
    expect((await (await call("GET", "/templates", u.user_id)).json() as any[])[0].url).toBe("http://localhost/dash#templates");
});

const setup = async (paired = true) => {
    const u = await makeUser();
    const device = await db.insertInto("devices").values({ user_id: u.user_id, name: "d", phone_number: "972500000000", paired }).returning("device_id").executeTakeFirstOrThrow();
    const contact = await db.insertInto("contacts").values({ user_id: u.user_id, first_name: "Dana", last_name: "Levi", phone: "972501234567" }).returning("contact_id").executeTakeFirstOrThrow();
    const template = await db.insertInto("templates").values({ user_id: u.user_id, name: "t", body: "Hi {{name}}! ({{first_name}}|{{last_name}})", lang: "en" }).returning("template_id").executeTakeFirstOrThrow();
    return { u, ids: { ...device, ...contact, ...template } };
};

test("send_message: unauthenticated → 401", async () => {
    expect((await app.request("/api/send", { method: "POST", body: "{}" })).status).toBe(401);
});

test("send_message: queues a standalone message due now (no schedule row) with the literal body", async () => {
    const { u, ids } = await setup();
    const res = await call("POST", "/send", u.user_id, { device_id: ids.device_id, contact_id: ids.contact_id, message: " Hi {{name}}, literal " });
    expect(res.status).toBe(202);
    const out = (await res.json()) as { run_id: number; body: string };
    expect(out.body).toBe("Hi {{name}}, literal");
    const due = await db.selectFrom("run_at").select(["at", "schedule_id", "body"]).where("user_id", "=", u.user_id).where("run_at_id", "=", out.run_id).executeTakeFirstOrThrow();
    expect(due.at.getTime()).toBeLessThanOrEqual(Date.now());
    expect(due.schedule_id).toBeNull();
    expect(due.body).toBe("Hi {{name}}, literal");
    expect(await db.selectFrom("schedules").select("schedule_id").where("user_id", "=", u.user_id).execute()).toEqual([]);
});

test("send_message: validation, unknown ids, unpaired device, other users", async () => {
    const { u, ids } = await setup();
    expect((await call("POST", "/send", u.user_id, { device_id: 1 })).status).toBe(400);
    const m = { device_id: ids.device_id, contact_id: ids.contact_id, message: "hi" };
    expect((await call("POST", "/send", u.user_id, { ...m, message: "  " })).status).toBe(400);
    expect((await call("POST", "/send", u.user_id, { ...m, contact_id: 999999999 })).status).toBe(404);
    const other = await makeUser();
    expect((await call("POST", "/send", other.user_id, m)).status).toBe(404);
    const unpaired = await setup(false);
    expect((await call("POST", "/send", unpaired.u.user_id, { ...m, device_id: unpaired.ids.device_id, contact_id: unpaired.ids.contact_id })).status).toBe(409);
});

test("schedules: unauthenticated → 401", async () => {
    expect((await app.request("/api/schedules")).status).toBe(401);
    expect((await app.request("/api/schedule", { method: "POST", body: "{}" })).status).toBe(401);
    expect((await app.request("/api/usage")).status).toBe(401);
});

test("schedules: add, list with description, edit re-plans, delete", async () => {
    const { u, ids } = await setup();
    const body = { title: " Dana's birthday ", ...ids, dtstart: "2026-03-03T09:00", rrule: "FREQ=YEARLY;BYMONTH=3;BYMONTHDAY=3" };
    const add = await call("POST", "/schedule", u.user_id, body);
    expect(add.status).toBe(201);
    const s = (await add.json()) as { schedule_id: number };
    expect(s).toMatchObject({ title: "Dana's birthday", contact_name: "Dana Levi", template_name: "t", device_name: "d", dtstart: "2026-03-03T09:00:00", completed: false, next_run: expect.any(String) });
    expect((s as any).description).toMatch(/^Every year on March 3 at 09:00, starting 2026-03-03$/);
    const { credits, warning, ...listed } = s as any;
    expect(credits).toEqual({ balance: FREE_CREDITS, per_run: 1 });
    expect(warning).toBeUndefined();
    expect(await (await call("GET", "/schedules", u.user_id)).json()).toEqual([listed]);

    await db.updateTable("schedules").set({ completed: true }).where("schedule_id", "=", s.schedule_id).execute();
    const put = await call("PUT", `/schedule/${s.schedule_id}`, u.user_id, { ...body, rrule: "FREQ=DAILY;COUNT=1", dtstart: "2030-03-03 10:30:15" });
    expect(put.status).toBe(200);
    expect(await put.json()).toMatchObject({ schedule_id: s.schedule_id, completed: false, next_run: expect.stringMatching(/^2030-03-03T/), description: "Once on 2030-03-03 at 10:30", dtstart: "2030-03-03T10:30:15" });

    expect((await call("DELETE", `/schedule/${s.schedule_id}`, u.user_id)).status).toBe(200);
    expect((await call("DELETE", `/schedule/${s.schedule_id}`, u.user_id)).status).toBe(404);
});

test("schedules: validation and cross-user references", async () => {
    const { u, ids } = await setup();
    const ok = { title: "t", ...ids, dtstart: "2026-03-03T09:00", rrule: "FREQ=DAILY" };
    for (const bad of [{ title: "" }, { dtstart: "tomorrow" }, { dtstart: "2026-02-31T09:00" }, { rrule: "nope" }, { rrule: "INTERVAL=2" }, { rrule: "DTSTART:20260303T090000\nRRULE:FREQ=DAILY" }])
        expect((await call("POST", "/schedule", u.user_id, { ...ok, ...bad })).status).toBe(400);
    const other = await setup();
    expect((await call("POST", "/schedule", u.user_id, { ...ok, contact_id: other.ids.contact_id })).status).toBe(404);
    expect((await call("PUT", "/schedule/999999999", u.user_id, ok)).status).toBe(404);
    const s = (await (await call("POST", "/schedule", other.u.user_id, { ...ok, ...other.ids })).json()) as { schedule_id: number };
    expect(await (await call("GET", "/schedules", u.user_id)).json()).toEqual([]);
    expect((await call("PUT", `/schedule/${s.schedule_id}`, u.user_id, ok)).status).toBe(404);
    expect((await call("DELETE", `/schedule/${s.schedule_id}`, u.user_id)).status).toBe(404);
});

test("schedules: a rule with no future occurrence is rejected, recurring rules that started in the past are not", async () => {
    const { u, ids } = await setup();
    const ok = { title: "t", ...ids, dtstart: "2030-03-03T09:00", rrule: "FREQ=DAILY;COUNT=1" };
    const past = await call("POST", "/schedule", u.user_id, { ...ok, dtstart: "2020-01-01T09:00" });
    expect(past.status).toBe(400);
    expect(((await past.json()) as any).message).toContain("no later occurrence");
    expect((await call("POST", "/schedule", u.user_id, ok)).status).toBe(201);
    const yearly = await call("POST", "/schedule", u.user_id, { ...ok, dtstart: "2020-03-03T09:00", rrule: "FREQ=YEARLY;BYMONTH=3;BYMONTHDAY=3" });
    expect(yearly.status).toBe(201);
    const { schedule_id } = (await yearly.json()) as { schedule_id: number };
    expect((await call("PUT", `/schedule/${schedule_id}`, u.user_id, { ...ok, dtstart: "2020-01-01T09:00" })).status).toBe(400);
});

const spec = (ids: any, extra: object = {}) => ({ title: "t", device_id: ids.device_id, contact_id: ids.contact_id, template_id: ids.template_id, dtstart: "2030-03-03T09:00", rrule: "FREQ=DAILY;COUNT=1", ...extra });

test("schedules: batch add creates valid specs and reports invalid ones by index", async () => {
    const { u, ids } = await setup();
    const other = await setup();
    const res = await call("POST", "/schedules", u.user_id, {
        schedules: [spec(ids), spec(ids, { contact_id: other.ids.contact_id }), spec(ids, { dtstart: "2020-01-01T09:00" }), spec(ids, { rrule: "nope" }), spec(ids, { title: "second" })],
    });
    expect(res.status).toBe(201);
    const body = (await res.json()) as any;
    expect(body.created.map((s: any) => s.title)).toEqual(["t", "second"]);
    expect(body.invalid.map((i: any) => i.index)).toEqual([1, 2, 3]);
    expect(body.invalid[0].error).toContain("contact");
    expect(body.invalid[1].error).toContain("no later occurrence");
    expect(body.credits).toEqual({ balance: FREE_CREDITS, per_run_total: 2 });
    expect(body.warning).toBeUndefined();
    expect((await (await call("GET", "/schedules", u.user_id)).json() as any[]).length).toBe(2);
});

test("schedules: a batch that does not fit the schedule limit inserts nothing and says how many fit", async () => {
    const { u, ids } = await setup();
    await db.insertInto("schedules").values(Array.from({ length: 49 }, (_, i) => ({ user_id: u.user_id, title: `s${i}`, device_id: ids.device_id, contact_id: ids.contact_id, template_id: ids.template_id, dtstart: "2030-03-03T09:00", rrule: "FREQ=DAILY" }))).execute();
    const res = await call("POST", "/schedules", u.user_id, { schedules: [spec(ids), spec(ids)] });
    expect(res.status).toBe(429);
    expect(await res.json()).toMatchObject({ error: "limit", resource: "schedules", limit: 50, remaining: 1 });
    expect((await (await call("GET", "/schedules", u.user_id)).json() as any[]).length).toBe(49);
});

test("schedules: the credits summary warns when the balance cannot cover one run", async () => {
    const { u, ids } = await setup();
    await spendCredits(u.user_id, FREE_CREDITS - 1);
    const res = await call("POST", "/schedules", u.user_id, { schedules: [spec(ids), spec(ids)] });
    const body = (await res.json()) as any;
    expect(body.credits).toEqual({ balance: 1, per_run_total: 2 });
    expect(body.warning).toContain("needs 2 credits, you have 1");
    const one = (await (await call("POST", "/schedule", u.user_id, spec(ids))).json()) as any;
    expect(one.credits).toEqual({ balance: 1, per_run: 1 });
    expect(one.warning).toBeUndefined();
    await spendCredits(u.user_id, 1);
    const none = (await (await call("POST", "/schedule", u.user_id, spec(ids))).json()) as any;
    expect(none.warning).toContain("needs 1 credit, you have 0");
    expect(none.warning).not.toMatch(/buy|dash#usage/i); // assistants must not push purchases
});

test("schedules: a finished one-off can still be renamed; editing a missing schedule is a 404 even with a past start", async () => {
    const { u, ids } = await setup();
    const row = { user_id: u.user_id, title: "old", device_id: ids.device_id, contact_id: ids.contact_id, template_id: ids.template_id, dtstart: "2020-01-01T09:00:00", rrule: "FREQ=DAILY;COUNT=1" };
    const { schedule_id } = await db.insertInto("schedules").values(row).returning("schedule_id").executeTakeFirstOrThrow();
    const body = { title: "renamed", ...ids, dtstart: "2020-01-01T09:00", rrule: "FREQ=DAILY;COUNT=1" };
    const ok = await call("PUT", `/schedule/${schedule_id}`, u.user_id, body);
    expect(ok.status).toBe(200);
    expect(await ok.json()).toMatchObject({ title: "renamed" });
    expect((await call("PUT", `/schedule/${schedule_id}`, u.user_id, { ...body, dtstart: "2020-02-02T09:00" })).status).toBe(400);
    expect((await call("PUT", "/schedule/999999999", u.user_id, body)).status).toBe(404);
});

test("the privacy page no longer claims to store birthdays", async () => {
    const html = await (await app.request("/en/privacy")).text();
    expect(html).not.toContain("optional birthdays");
    expect(html).toContain("Your contacts (names");
});

test("the privacy page states retention periods and names who receives data", async () => {
    const html = await (await app.request("/en/privacy")).text();
    expect(html).toContain("How long we keep it");
    for (const name of ["WhatsApp", "DigitalOcean", "Cloudflare", "Firebase", "Discord", "Resend", "Dodo Payments"]) expect(html, name).toContain(name);
    expect(html).not.toContain("Unpairing a device removes");
});

test("usage: paginates the history 20 per page, newest first, scoped to the user", async () => {
    const { u, ids } = await setup();
    const s = (await (await call("POST", "/schedule", u.user_id, { title: "T", ...ids, dtstart: "2026-03-03T09:00", rrule: "FREQ=DAILY" })).json()) as { schedule_id: number };
    for (let i = 0; i < 25; i++) {
        const day = new Date(Date.UTC(2026, 0, 1 + i));
        const run_at_id = await seedRun({ user_id: u.user_id, schedule_id: s.schedule_id }, day);
        await db.updateTable("run_at").set({ body: `m${i}` }).where("run_at_id", "=", run_at_id).execute();
        await db.insertInto("sent").values({ run_at_id, user_id: u.user_id, status: i === 0 ? "failed" : "sent", created_at: day }).execute();
    }
    const p1 = (await (await call("GET", "/usage", u.user_id)).json()) as any;
    expect(p1).toMatchObject({ page: 1, page_size: 20, total: 25, pages: 2 });
    expect(p1.items).toHaveLength(20);
    expect(p1.items[0]).toMatchObject({ body: "m24", title: "T", contact_name: "Dana Levi", status: "sent", run_id: expect.any(Number) });
    expect(p1.items[0]).not.toHaveProperty("attempt_id");
    expect(p1.usage.credits.balance).toBe(FREE_CREDITS - 24);
    const p2 = (await (await call("GET", "/usage?page=2", u.user_id)).json()) as any;
    expect(p2.items.map((i: any) => i.body)).toEqual(["m4", "m3", "m2", "m1", "m0"]);
    expect((await call("GET", "/usage?page=0", u.user_id)).status).toBe(400);
    expect((await (await call("GET", "/usage", (await makeUser()).user_id)).json() as any).total).toBe(0);
});

test("schedules: the tier's active-schedule cap → 429 (completed ones don't count)", { timeout: 60000 }, async () => {
    const { u, ids } = await setup();
    const row = { user_id: u.user_id, device_id: ids.device_id, contact_id: ids.contact_id, template_id: ids.template_id, dtstart: "2026-03-03T09:00:00", rrule: "FREQ=DAILY" };
    await db.insertInto("schedules").values(Array.from({ length: 50 }, () => row)).execute();
    const body = { title: "over", ...ids, dtstart: "2026-03-03T09:00", rrule: "FREQ=DAILY" };
    const over = await call("POST", "/schedule", u.user_id, body);
    expect(over.status).toBe(429);
    expect(await over.json()).toEqual({ error: "limit", resource: "schedules", limit: 50 });
    await db.updateTable("schedules").set({ completed: true }).where("schedule_id", "=", (await db.selectFrom("schedules").select("schedule_id").where("user_id", "=", u.user_id).executeTakeFirstOrThrow()).schedule_id).execute();
    expect((await call("POST", "/schedule", u.user_id, body)).status).toBe(201);
});

test("template image routes: set, bad image → 400, other user → 404, delete", async () => {
    const sharp = (await import("sharp")).default;
    const { memorySpace, setSpace } = await import("./media");
    const space = memorySpace();
    setSpace(space);
    try {
        const a = await makeUser();
        const b = await makeUser();
        const t = await db.insertInto("templates").values({ user_id: a.user_id, name: "t", body: "hi", lang: "en" }).returning("template_id").executeTakeFirstOrThrow();
        const image_base64 = (await sharp({ create: { width: 20, height: 20, channels: 3, background: "#a10" } }).png().toBuffer()).toString("base64");
        const req = (method: string, cookie: string, body?: unknown) =>
            app.request(`/api/template/${t.template_id}/image`, { method, headers: { "content-type": "application/json", cookie }, ...(body ? { body: JSON.stringify(body) } : {}) });
        expect((await req("PUT", cookieFor(b.user_id), { image_base64 })).status).toBe(404);
        expect((await req("PUT", cookieFor(a.user_id), { image_base64: "bm9wZQ==" })).status).toBe(400);
        const ok = await req("PUT", cookieFor(a.user_id), { image_base64 });
        expect(ok.status).toBe(200);
        expect(((await ok.json()) as any).url).toStartWith("https://media.berta.co/");
        expect(space.objects.size).toBe(1);
        expect((await req("DELETE", cookieFor(b.user_id))).status).toBe(404);
        expect((await req("DELETE", cookieFor(a.user_id))).status).toBe(200);
        expect(space.objects.size).toBe(0);
    } finally {
        setSpace(undefined);
    }
}, 60_000);

const tokensOf = async (user_id: number) => (await db.selectFrom("push_tokens").select("token").where("user_id", "=", user_id).execute()).map((r) => r.token);

test("push token: register is idempotent, moves between users, delete is scoped, validated", async () => {
    const a = await makeUser();
    const b = await makeUser();
    const t = `t-${crypto.randomUUID()}`;
    expect((await app.request("/api/push-token", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ token: t }) })).status).toBe(401);
    expect((await call("POST", "/push-token", a.user_id, { token: t })).status).toBe(200);
    expect((await call("POST", "/push-token", a.user_id, { token: t })).status).toBe(200);
    expect(await tokensOf(a.user_id)).toEqual([t]);
    expect((await call("POST", "/push-token", a.user_id, { token: "" })).status).toBe(400);
    // another account on the same browser takes the token over
    expect((await call("POST", "/push-token", b.user_id, { token: t })).status).toBe(200);
    expect(await tokensOf(a.user_id)).toEqual([]);
    expect(await tokensOf(b.user_id)).toEqual([t]);
    // delete only removes the caller's own row
    expect((await call("DELETE", "/push-token", a.user_id, { token: t })).status).toBe(200);
    expect(await tokensOf(b.user_id)).toEqual([t]);
    expect((await call("DELETE", "/push-token", b.user_id, { token: t })).status).toBe(200);
    expect(await tokensOf(b.user_id)).toEqual([]);
});

const fb = (path: string, method: string, cookie?: string, body?: unknown) =>
    app.request(`/api/feedback${path}`, { method, headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });

test("feedback routes: auth, post, vote, delete, limit; no listing", async () => {
    expect((await fb("", "POST", undefined, { body: "x" })).status).toBe(401);
    const a = cookieFor((await makeUser()).user_id);
    const b = cookieFor((await makeUser()).user_id);
    const created = await fb("", "POST", a, { body: "hello" });
    expect(created.status).toBe(201);
    const { feedback_id } = (await created.json()) as any;
    expect((await fb("", "POST", a, { body: "  " })).status).toBe(400);
    // Reading feedback is the public page's job only: other users' text never goes through the API or MCP.
    expect((await fb("", "GET", b)).status).toBe(404);
    expect(((await (await fb(`/${feedback_id}/vote`, "PUT", b)).json()) as any).votes).toBe(1);
    expect(((await (await fb(`/${feedback_id}/vote`, "DELETE", b)).json()) as any).votes).toBe(0);
    expect((await fb(`/${feedback_id}`, "DELETE", b)).status).toBe(404);
    expect((await fb(`/${feedback_id}/vote`, "PUT", b)).status).toBe(200);
    expect((await fb("/2147483000/vote", "PUT", b)).status).toBe(404);
    expect((await fb(`/${feedback_id}`, "DELETE", a)).status).toBe(200);
    for (let i = 0; i < 10; i++) expect((await fb("", "POST", a, { body: `f${i}` })).status).toBe(201);
    const over = await fb("", "POST", a, { body: "over" });
    expect(over.status).toBe(429);
    expect(await over.json()).toMatchObject({ error: "limit", resource: "feedback", limit: 10 });
});

test("validated routes: malformed JSON is a 400 invalid, a schema failure lists its issues, no body is a 400", async () => {
    const u = await makeUser();
    const post = (body?: string) => app.request("/api/contact", { method: "POST", headers: { "content-type": "application/json", cookie: cookieFor(u.user_id) }, body });
    const malformed = await post("{nope");
    expect(malformed.status).toBe(400);
    expect(await malformed.json()).toMatchObject({ error: "invalid" });
    const wrong = await post(JSON.stringify({ first_name: 5 }));
    expect(wrong.status).toBe(400);
    const body = (await wrong.json()) as { error: string; issues: { path: unknown[] }[] };
    expect(body.error).toBe("invalid");
    expect(body.issues.some((i) => i.path[0] === "first_name")).toBe(true);
    expect((await post()).status).toBe(400);
});

test("validation sits behind the cookie check: no cookie is a 401 even for a bad body", async () => {
    const res = await app.request("/api/contact", { method: "POST", headers: { "content-type": "application/json" }, body: "{nope" });
    expect(res.status).toBe(401);
});
