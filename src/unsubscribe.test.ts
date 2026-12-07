// The opt-out page of promotional emails.
import { expect, setDefaultTimeout, test } from "bun:test"
import { db } from "../db"
import app from "./app"
import { makeUser } from "./test-util"
import { unsubscribeToken, verifyUnsubscribeToken } from "./unsubscribe"

setDefaultTimeout(60_000)

const optedOut = async (user_id: number) => (await db.selectFrom("users").select("email_opt_out_at").where("user_id", "=", user_id).executeTakeFirstOrThrow()).email_opt_out_at

test("the token names the user and cannot be forged", () => {
    const t = unsubscribeToken(7)
    expect(verifyUnsubscribeToken(t)).toBe(7)
    expect(verifyUnsubscribeToken(t.replace(/^7\./, "8."))).toBeNull()
    expect(verifyUnsubscribeToken("junk")).toBeNull()
    expect(verifyUnsubscribeToken(`${t}.x`)).toBeNull()
})

test("opening the link only asks; the post opts out, also cross-origin without a cookie (one-click)", async () => {
    const u = await makeUser()
    const path = `/unsubscribe/${unsubscribeToken(u.user_id)}`
    const ask = await app.request(path)
    expect(ask.status).toBe(200)
    expect(await ask.text()).toContain("<form")
    expect(ask.headers.get("x-robots-tag")).toBe("noindex")
    expect(await optedOut(u.user_id)).toBeNull()

    const done = await app.request(path, { method: "POST", headers: { origin: "https://mail.example", "content-type": "application/x-www-form-urlencoded" }, body: "List-Unsubscribe=One-Click" })
    expect(done.status).toBe(200)
    const at = await optedOut(u.user_id)
    expect(at).not.toBeNull()
    await app.request(path, { method: "POST" })
    expect(await optedOut(u.user_id)).toEqual(at)
    expect(await (await app.request(path)).text()).not.toContain("<form")
})

test("the page is in the user's language; a bad link is a 404", async () => {
    const u = await makeUser()
    await db.updateTable("users").set({ lang: "he" }).where("user_id", "=", u.user_id).execute()
    expect(await (await app.request(`/unsubscribe/${unsubscribeToken(u.user_id)}`)).text()).toContain('dir="rtl"')
    expect((await app.request("/unsubscribe/nope")).status).toBe(404)
    expect((await app.request("/unsubscribe/nope", { method: "POST" })).status).toBe(404)
})
