import { expect, test } from "bun:test";
import { hc } from "hono/client";
import type { ApiType } from "./api-routes";

// Compile-time checks (run by `bun run typecheck`): the client inferred from the route chain knows the routes and their bodies.
test("ApiType is inferred from the route chain", () => {
    const c = hc<ApiType>("http://localhost/api");
    const _ok = () => c.contact.$post({ json: { first_name: "Ann", phone: "15551234567" } });
    // @ts-expect-error first_name must be a string
    const _bad = () => c.contact.$post({ json: { first_name: 5 } });
    const _list = () => c.contacts.$get();
    const _edit = () => c.contact[":id"].$put({ param: { id: "1" }, json: { first_name: "Ann", phone: "15551234567" } });
    void [_ok, _bad, _list, _edit];
    expect(typeof c.contact.$post).toBe("function");
});
