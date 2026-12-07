import { expect, test } from "bun:test";
import { db } from "../db";
import { getUserIdFromBearer } from "./oauth";
import { bearerFor, makeUser } from "./test-util";

test("getUserIdFromBearer resolves a live access token", async () => {
    const u = await makeUser();
    const t = await bearerFor(u.user_id);
    expect(await getUserIdFromBearer(`Bearer ${t}`)).toBe(u.user_id);
    expect(await getUserIdFromBearer(`bearer ${t}`)).toBe(u.user_id);
});

test("getUserIdFromBearer returns null for anything else, including expired tokens", async () => {
    const u = await makeUser();
    const t = await bearerFor(u.user_id);
    for (const bad of [undefined, "", "Bearer", "Bearer x", `Basic ${t}`, t, `Bearer ${t}x`, `Bearer ${t.slice(0, -1)}`, `Bearer ${"a".repeat(5000)}`, "Bearer %%%%%%%%%%%%%%%%%%%%%%%%"]) {
        expect(await getUserIdFromBearer(bad)).toBeNull();
    }
    await db.updateTable("oauth_tokens").set({ access_expires_at: new Date(Date.now() - 1000) }).where("user_id", "=", u.user_id).execute();
    expect(await getUserIdFromBearer(`Bearer ${t}`)).toBeNull();
});
