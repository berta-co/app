import { expect, test } from "bun:test";
import app from "./app";
import { isSameOriginRequest } from "./origin";
import { cookieFor, makeUser, trackClient } from "./test-util";

const post = (path: string, headers: Record<string, string>, body = "{}") => app.request(path, { method: "POST", headers: { "content-type": "application/json", ...headers }, body });

test("security headers are set on pages and API responses", async () => {
    for (const path of ["/", "/api/contacts"]) {
        const res = await app.request(path);
        expect(res.headers.get("x-frame-options")).toBe("DENY");
        expect(res.headers.get("x-content-type-options")).toBe("nosniff");
        expect(res.headers.get("strict-transport-security")).toContain("max-age=");
        const csp = res.headers.get("content-security-policy")!;
        expect(csp).toContain("script-src 'self'");
        expect(csp).toContain("frame-ancestors 'none'");
        expect(res.headers.get("cross-origin-resource-policy")).toBeNull();
    }
});

test("cookie-authenticated POSTs from another origin are rejected, same-origin and header-less ones pass", async () => {
    const u = await makeUser();
    const cookie = cookieFor(u.user_id);
    const evil = await post("/api/contact", { cookie, origin: "https://evil.example" });
    expect(evil.status).toBe(403);
    const fetchSite = await post("/api/contact", { cookie, "sec-fetch-site": "cross-site" });
    expect(fetchSite.status).toBe(403);
    expect((await post("/logout", { cookie, origin: "https://evil.example" })).status).toBe(403);
    expect((await post("/dash/checkout/credits_100", { cookie, origin: "https://evil.example" })).status).toBe(403);

    const same = await post("/api/contact", { cookie, origin: "http://localhost" }); // passes the origin gate, then fails validation
    expect(same.status).toBe(400);
    expect((await post("/api/contact", { cookie })).status).toBe(400);
});

test("cross-origin endpoints (OAuth register, MCP, webhook) are not subject to the origin check", async () => {
    const res = await post("/oauth/register", { origin: "https://claude.ai" }, JSON.stringify({ redirect_uris: ["https://claude.example/cb"] }));
    expect(res.status).toBe(201);
    trackClient(((await res.json()) as any).client_id);
    expect((await post("/mcp", { origin: "https://claude.ai" })).status).toBe(401);
    expect((await post("/webhooks/dodo", { origin: "https://dodo.example" })).status).not.toBe(403);
});

test("isSameOriginRequest", () => {
    const h = (o: Record<string, string>) => new Headers(o);
    expect(isSameOriginRequest(h({ origin: "https://berta.co" }), "https://berta.co")).toBe(true);
    expect(isSameOriginRequest(h({ origin: "https://x.berta.co" }), "https://berta.co")).toBe(false);
    expect(isSameOriginRequest(h({ origin: "null" }), "https://berta.co")).toBe(false);
    expect(isSameOriginRequest(h({ "sec-fetch-site": "same-site" }), "https://berta.co")).toBe(false);
    expect(isSameOriginRequest(h({ "sec-fetch-site": "same-origin" }), "https://berta.co")).toBe(true);
    expect(isSameOriginRequest(h({}), "https://berta.co")).toBe(true);
});

test("registered client names are cleaned (control and bidi characters, length)", async () => {
    const res = await post("/oauth/register", {}, JSON.stringify({ client_name: "Cl‮aude\n\u0000  AI " + "x".repeat(200), redirect_uris: ["https://claude.example/cb"] }));
    const body = (await res.json()) as any;
    trackClient(body.client_id);
    expect(body.client_name).toMatch(/^Cl aude AI x+$/);
    expect(body.client_name.length).toBeLessThanOrEqual(60);
});
