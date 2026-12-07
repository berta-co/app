import { createHmac } from "node:crypto";
import { expect, setDefaultTimeout, test } from "bun:test";
import { config } from "../config";
import { db } from "../db";
import app from "./app";
import { BillingError, confirmCheckout, createCheckout, dodoMode, verifyWebhook, verifyWebhookAny } from "./billing";
import { grantCredits, notifyRunway } from "./credits";
import { pauseAll } from "./pause";
import { LOW_CREDITS, FREE_CREDITS } from "./limits";
import { getBalance, getUsage } from "./quota";
import { Notification } from "./notifications";
import { cookieFor, makeUser, spendCredits, quietConsole } from "./test-util";

// What the expected failures here log is kept out of the test output.
quietConsole();

setDefaultTimeout(60_000);
const SECRET = "whsec_" + Buffer.from("test-secret-test-secret-test-secret").toString("base64");
process.env.DODO_WEBHOOK_SECRET = SECRET;
const P = config.dodo.products.test;

const sign = (id: string, ts: number, body: string, secret = SECRET) => `v1,${createHmac("sha256", Buffer.from(secret.replace(/^whsec_/, ""), "base64")).update(`${id}.${ts}.${body}`).digest("base64")}`;
const now = () => Math.floor(Date.now() / 1000);
const post = (event: unknown, opts: { sig?: string; ts?: number; secret?: string } = {}) => {
    const body = JSON.stringify(event);
    const ts = opts.ts ?? now();
    const id = "msg_" + crypto.randomUUID();
    return app.request("/webhooks/dodo", {
        method: "POST",
        headers: { "content-type": "application/json", "webhook-id": id, "webhook-timestamp": String(ts), "webhook-signature": opts.sig ?? sign(id, ts, body, opts.secret) },
        body,
    });
};
const paid = (user_id: number, sku: keyof typeof P, payment_id = "pay_" + crypto.randomUUID()) => ({
    type: "payment.succeeded",
    data: { payment_id, metadata: { user_id: String(user_id), sku }, product_cart: [{ product_id: P[sku], quantity: 1 }] },
});
const limitsOf = async (user_id: number) => {
    const u = await getUsage(user_id);
    return [u.contacts.limit, u.templates.limit, u.schedules.limit];
};

test("verifyWebhook: valid, tampered, stale, missing and multi-signature headers", () => {
    const body = '{"a":1}';
    const ts = now();
    const good = sign("id1", ts, body);
    const h = (o: object = {}) => ({ id: "id1", timestamp: String(ts), signature: good, ...o });
    expect(verifyWebhook(h(), body, SECRET)).toBe(true);
    expect(verifyWebhook(h({ signature: `v1,AAAA ${good}` }), body, SECRET)).toBe(true);
    expect(verifyWebhook(h(), body + " ", SECRET)).toBe(false);
    expect(verifyWebhook(h(), body, "whsec_" + Buffer.from("other").toString("base64"))).toBe(false);
    expect(verifyWebhook(h({ id: "id2" }), body, SECRET)).toBe(false);
    expect(verifyWebhook(h({ timestamp: String(ts - 3600) }), body, SECRET)).toBe(false);
    expect(verifyWebhook(h({ signature: good.replace("v1", "v2") }), body, SECRET)).toBe(false);
    expect(verifyWebhook(h({ signature: null }), body, SECRET)).toBe(false);
});

test("webhook: unsigned, wrongly signed and stale requests are rejected and change nothing", async () => {
    const u = await makeUser();
    const ev = paid(u.user_id, "credits_100");
    expect((await post(ev, { sig: "v1,AAAA" })).status).toBe(401);
    expect((await post(ev, { secret: "whsec_" + Buffer.from("x").toString("base64") })).status).toBe(401);
    expect((await post(ev, { ts: now() - 3600 })).status).toBe(401);
    expect((await app.request("/webhooks/dodo", { method: "POST", body: JSON.stringify(ev) })).status).toBe(401);
    expect(await getBalance(u.user_id)).toBe(FREE_CREDITS);
});

test("payment.succeeded for a credit pack grants it exactly once", async () => {
    const u = await makeUser();
    const ev = paid(u.user_id, "credits_350");
    expect(await (await post(ev)).json()).toEqual({ result: "fulfilled" });
    expect(await getBalance(u.user_id)).toBe(FREE_CREDITS + 350);
    expect(await (await post(ev)).json()).toEqual({ result: "ignored" }); // Dodo retry
    expect(await getBalance(u.user_id)).toBe(FREE_CREDITS + 350);
});

test("payment.succeeded for a limit add-on raises only that limit, and can be bought repeatedly", async () => {
    const u = await makeUser();
    expect(await limitsOf(u.user_id)).toEqual([50, 5, 50]);
    await post(paid(u.user_id, "contacts_50"));
    expect(await limitsOf(u.user_id)).toEqual([100, 5, 50]);
    await post(paid(u.user_id, "contacts_50"));
    await post(paid(u.user_id, "templates_5"));
    await post(paid(u.user_id, "schedules_50"));
    expect(await limitsOf(u.user_id)).toEqual([150, 10, 100]);
    expect(await getBalance(u.user_id)).toBe(FREE_CREDITS); // add-ons grant no credits
    const same = paid(u.user_id, "contacts_50");
    await post(same);
    await post(same); // webhook retry
    expect(await limitsOf(u.user_id)).toEqual([200, 10, 100]);
});

test("payment.succeeded with unknown product, missing metadata or other events is ignored", async () => {
    const u = await makeUser();
    const unknown = { type: "payment.succeeded", data: { payment_id: "pay_x" + crypto.randomUUID(), metadata: { user_id: String(u.user_id) }, product_cart: [{ product_id: "pdt_other" }] } };
    expect(await (await post(unknown)).json()).toEqual({ result: "ignored" });
    const noUser = paid(u.user_id, "credits_100");
    delete (noUser.data.metadata as any).user_id;
    expect(await (await post(noUser)).json()).toEqual({ result: "ignored" });
    expect(await (await post({ type: "payment.failed", data: { payment_id: "pay_f" } })).json()).toEqual({ result: "ignored" });
    expect(await (await post({ type: "refund.succeeded", data: { payment_id: "pay_unknown" } })).json()).toEqual({ result: "ignored" });
    expect(await getBalance(u.user_id)).toBe(FREE_CREDITS);
});

test("refund.succeeded revokes the pack (balance may go negative) and is idempotent", async () => {
    const u = await makeUser();
    const ev = paid(u.user_id, "credits_100");
    await post(ev);
    const refund = { type: "refund.succeeded", data: { payment_id: ev.data.payment_id, refund_id: "ref_1" } };
    expect(await (await post(refund)).json()).toEqual({ result: "refunded" });
    expect(await getBalance(u.user_id)).toBe(FREE_CREDITS);
    expect(await (await post(refund)).json()).toEqual({ result: "ignored" });
    expect(await getBalance(u.user_id)).toBe(FREE_CREDITS);
});

test("refund of an add-on gives that limit back (and only that one)", async () => {
    const u = await makeUser();
    const a = paid(u.user_id, "contacts_50");
    const b = paid(u.user_id, "contacts_50");
    await post(a);
    await post(b);
    await post(paid(u.user_id, "templates_5"));
    expect(await limitsOf(u.user_id)).toEqual([150, 10, 50]);
    await post({ type: "refund.succeeded", data: { payment_id: a.data.payment_id } });
    expect(await limitsOf(u.user_id)).toEqual([100, 10, 50]);
    await post({ type: "refund.succeeded", data: { payment_id: a.data.payment_id } }); // replay
    expect(await limitsOf(u.user_id)).toEqual([100, 10, 50]);
    await post({ type: "refund.succeeded", data: { payment_id: b.data.payment_id } });
    expect(await limitsOf(u.user_id)).toEqual([50, 10, 50]);
});

test("the 24 hour add-on raises the limit by 20 per payment, once each, and a refund takes it back", async () => {
    const u = await makeUser();
    const limit = async () => (await getUsage(u.user_id)).daily_messages.limit;
    const a = paid(u.user_id, "daily_messages_20");
    await post(a);
    expect(await limit()).toBe(70);
    await post(a); // replay
    expect(await limit()).toBe(70);
    await post(paid(u.user_id, "daily_messages_20"));
    expect(await limit()).toBe(90);
    await post({ type: "refund.succeeded", data: { payment_id: a.data.payment_id } });
    expect(await limit()).toBe(70);
});

const SPENT_TYPES = [Notification.RunwayDays30, Notification.RunwayDays7, Notification.RunwayDays2, Notification.OutOfCredits];
const sentTypes = async (user_id: number) => (await db.selectFrom("notifications").select("type").where("user_id", "=", user_id).where("type", "in", SPENT_TYPES).execute()).map((r) => r.type).sort();

test("a purchase re-arms the credit emails", async () => {
    const u = await makeUser();
    await spendCredits(u.user_id, FREE_CREDITS - 2); // balance 2 at 40/30 a day: under 2 days left
    await notifyRunway(u.user_id);
    expect(await sentTypes(u.user_id)).not.toEqual([]);
    await post(paid(u.user_id, "credits_100"));
    expect(await sentTypes(u.user_id)).toEqual([]); // 102 credits at under 2 a day: well over 30 days, all cleared
});

test("runway alerts: nothing without a recent pace or with plenty left", async () => {
    const u = await makeUser();
    await notifyRunway(u.user_id);
    expect(await sentTypes(u.user_id)).toEqual([]); // nothing sent recently: no estimate
    await spendCredits(u.user_id, 3); // balance 27 at 0.1/day: 270 days
    await notifyRunway(u.user_id);
    expect(await sentTypes(u.user_id)).toEqual([]);
});

test("runway alerts: 30, then 7, then 2 days", async () => {
    const u = await makeUser();
    await spendCredits(u.user_id, FREE_CREDITS / 2); // as many left as spent in 30 days: exactly 30 days
    await notifyRunway(u.user_id);
    expect(await sentTypes(u.user_id)).toEqual([Notification.RunwayDays30]);
    await spendCredits(u.user_id, FREE_CREDITS / 2 - 5); // balance 5 at 37/30 a day: 4 days
    await notifyRunway(u.user_id);
    expect(await sentTypes(u.user_id)).toEqual([Notification.RunwayDays30, Notification.RunwayDays7]);
    await notifyRunway(u.user_id);
    expect(await sentTypes(u.user_id)).toEqual([Notification.RunwayDays30, Notification.RunwayDays7]); // not repeated
    await spendCredits(u.user_id, 4); // balance 1 at 41/30 a day: under 1 day
    await notifyRunway(u.user_id);
    expect(await sentTypes(u.user_id)).toEqual([Notification.RunwayDays30, Notification.RunwayDays7, Notification.RunwayDays2]);
});

test("a jump straight to under 2 days sends only the 2-day alert but marks the others", async () => {
    const u = await makeUser();
    await spendCredits(u.user_id, FREE_CREDITS - 1); // balance 1 at 41/30 a day
    await notifyRunway(u.user_id);
    expect(await sentTypes(u.user_id)).toEqual([Notification.RunwayDays30, Notification.RunwayDays7, Notification.RunwayDays2]);
});

test("out of credits: pauses the schedules, one notification, cleared when credits are added", async () => {
    const u = await makeUser();
    await grantCredits(u.user_id, -FREE_CREDITS); // balance 0
    await pauseAll(u.user_id);
    await pauseAll(u.user_id);
    expect(await sentTypes(u.user_id)).toEqual([Notification.OutOfCredits]);
    await grantCredits(u.user_id, 5);
    expect(await sentTypes(u.user_id)).toEqual([]);
});

test("dashboard: checkout needs a login; unknown products 404; low credits are in the embedded state", async () => {
    const u = await makeUser();
    expect((await app.request("/dash/checkout/credits_100", { method: "POST" })).headers.get("location")).toBe("/login");
    expect((await app.request("/dash/checkout/nope", { method: "POST", headers: { cookie: cookieFor(u.user_id) } })).status).toBe(404);
    const credits = async () => {
        const html = await (await app.request("/en/dash", { headers: { cookie: cookieFor(u.user_id) } })).text();
        return JSON.parse(/<script id="boot" type="application\/json">([\s\S]*?)<\/script>/.exec(html)![1]!).credits;
    };
    expect((await credits()).low).toBe(false);
    await grantCredits(u.user_id, -(FREE_CREDITS - 5));
    expect(await credits()).toEqual({ balance: 5, granted: 5, low: true, sent_30d: 0, days_left: null, footer: true });
});

/** Replaces fetch for the duration of `fn`, answering Dodo API calls from `routes`. */
const withDodo = async (routes: Record<string, unknown>, fn: () => Promise<void>) => {
    const real = globalThis.fetch;
    const calls: { url: string; init?: RequestInit }[] = [];
    process.env.DODO_API_KEY_TEST ??= "test_key";
    globalThis.fetch = (async (url: string, init?: RequestInit) => {
        calls.push({ url: String(url), init });
        const path = String(url).replace("https://test.dodopayments.com", "");
        return path in routes ? Response.json(routes[path]) : new Response("{}", { status: 404 });
    }) as typeof fetch;
    try {
        await fn();
    } finally {
        globalThis.fetch = real;
    }
    return calls;
};

test("dodo mode is test outside production", () => {
    expect(dodoMode()).toBe("test");
});

test("createCheckout: sends our product, the user's email and metadata; add-ons can be bought repeatedly", async () => {
    const u = await makeUser();
    const calls = await withDodo({ "/checkouts": { session_id: "cks_abc", checkout_url: "https://test.checkout.dodopayments.com/session/cks_abc" } }, async () => {
        expect(await createCheckout(u.user_id, "credits_100", "https://x/dash")).toEqual({ session_id: "cks_abc", checkout_url: "https://test.checkout.dodopayments.com/session/cks_abc" });
        await expect(createCheckout(u.user_id, "bogus", "https://x")).rejects.toBeInstanceOf(BillingError);
        await expect(createCheckout(u.user_id, "contacts_50", "https://x")).resolves.toBeDefined();
        await expect(createCheckout(u.user_id, "contacts_50", "https://x")).resolves.toBeDefined();
    });
    const sent = JSON.parse(String(calls[0]!.init!.body));
    expect(sent).toMatchObject({ product_cart: [{ product_id: P.credits_100, quantity: 1 }], return_url: "https://x/dash", metadata: { user_id: String(u.user_id), sku: "credits_100" } });
    expect(sent.customer.email).toContain("@");
});

test("confirmCheckout: pending until paid, then fulfils once (the webhook replay is a no-op); other users' payments are refused", async () => {
    const u = await makeUser();
    const other = await makeUser();
    const payment = (user: number) => ({ payment_id: "pay_c1", status: "succeeded", metadata: { user_id: String(user), sku: "credits_100" }, product_cart: [{ product_id: P.credits_100 }] });
    await withDodo({ "/checkouts/cks_open": { payment_id: null, payment_status: null }, "/checkouts/cks_failed": { payment_id: "pay_f", payment_status: "failed" } }, async () => {
        expect(await confirmCheckout(u.user_id, "cks_open")).toEqual({ status: "pending" });
        expect(await confirmCheckout(u.user_id, "cks_failed")).toEqual({ status: "pending" });
    });
    expect(await getBalance(u.user_id)).toBe(FREE_CREDITS);
    await expect(confirmCheckout(u.user_id, "../x")).rejects.toBeInstanceOf(BillingError);

    const id = "pay_" + crypto.randomUUID();
    const paidFor = (user: number) => ({ "/checkouts/cks_paid": { payment_id: id, payment_status: "succeeded" }, [`/payments/${id}`]: { ...payment(user), payment_id: id } });
    await withDodo(paidFor(other.user_id), async () => {
        await expect(confirmCheckout(u.user_id, "cks_paid")).rejects.toThrow("another account");
    });
    expect(await getBalance(u.user_id)).toBe(FREE_CREDITS);
    await withDodo(paidFor(u.user_id), async () => {
        expect(await confirmCheckout(u.user_id, "cks_paid")).toEqual({ status: "paid" });
        expect(await confirmCheckout(u.user_id, "cks_paid")).toEqual({ status: "paid" });
    });
    expect(await getBalance(u.user_id)).toBe(FREE_CREDITS + 100);
    await post({ type: "payment.succeeded", data: { ...payment(u.user_id), payment_id: id } }); // late webhook
    expect(await getBalance(u.user_id)).toBe(FREE_CREDITS + 100);
});

test("dashboard checkout routes: login required, JSON errors, unknown sku 404", async () => {
    const u = await makeUser();
    const cookie = { cookie: cookieFor(u.user_id) };
    expect((await app.request("/dash/checkout-confirm", { method: "POST" })).headers.get("location")).toBe("/login");
    expect((await app.request("/dash/checkout-confirm", { method: "POST", headers: { ...cookie, "content-type": "application/json" }, body: "{}" })).status).toBe(400);
    await withDodo({}, async () => {
        expect((await app.request("/dash/checkout/credits_100", { method: "POST", headers: cookie })).status).toBe(502); // Dodo said 404
    });
});

test("checkout-confirm lists the billing stores even when the webhook fulfilled first", async () => {
    const u = await makeUser();
    const id = "pay_" + crypto.randomUUID();
    const ev = paid(u.user_id, "credits_100", id);
    await post(ev);
    await withDodo({ "/checkouts/cks_paid": { payment_id: id, payment_status: "succeeded" }, [`/payments/${id}`]: { ...ev.data, status: "succeeded" } }, async () => {
        const res = await app.request("/dash/checkout-confirm", { method: "POST", headers: { cookie: cookieFor(u.user_id), "content-type": "application/json" }, body: JSON.stringify({ session_id: "cks_paid" }) });
        expect(await res.json()).toEqual({ status: "paid" });
        expect(res.headers.get("x-changed")!.split(",").sort()).toEqual(["credit_packs", "credits", "limits", "schedules"]);
    });
});

test("verifyWebhookAny: any of the comma-separated secrets verifies; none does not", () => {
    const other = "whsec_" + Buffer.from("another-secret-another-secret-123").toString("base64");
    const body = "{}";
    const ts = now();
    const h = (secret: string) => ({ id: "id1", timestamp: String(ts), signature: sign("id1", ts, body, secret) });
    expect(verifyWebhookAny(h(other), body, `${SECRET}, ${other}`)).toBe(true);
    expect(verifyWebhookAny(h(SECRET), body, `${SECRET},${other}`)).toBe(true);
    expect(verifyWebhookAny(h(other), body, SECRET)).toBe(false);
    expect(verifyWebhookAny(h(SECRET), body, " , ")).toBe(false);
});

test("a payment of the previous Dodo business (legacy product id) is still fulfilled", async () => {
    const u = await makeUser();
    const before = await getBalance(u.user_id);
    const res = await post({
        type: "payment.succeeded",
        data: { payment_id: "pay_" + crypto.randomUUID(), metadata: { user_id: String(u.user_id), sku: "credits_100" }, product_cart: [{ product_id: config.dodo.legacyProducts.test.credits_100, quantity: 1 }] },
    });
    expect(await res.json()).toEqual({ result: "fulfilled" });
    expect(await getBalance(u.user_id)).toBe(before + 100);
});
