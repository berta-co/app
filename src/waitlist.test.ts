import { afterEach, beforeEach, expect, setDefaultTimeout, test } from "bun:test"
import { sql } from "kysely"
import { db } from "../db"
import app from "./app"
import { activateNewUser, claimSpot, isActive, setMaxActive, waitlistStatus } from "./waitlist"
import { makeUser, trackUser } from "./test-util"

setDefaultTimeout(60_000)

// The test database is shared by the whole run: the limit is restored after each test.
let max = 0
beforeEach(async () => void (max = (await waitlistStatus()).max))
afterEach(async () => await setMaxActive(max))

const waiting = async () => (await makeUser({ active: false })).user_id
test("isActive is true only with activated_at", async () => {
    expect(await isActive((await makeUser()).user_id)).toBe(true)
    expect(await isActive(await waiting())).toBe(false)
    expect(await isActive(2147483000)).toBe(false)
})

test("claimSpot takes a free spot, and says when there is none", async () => {
    const id = await waiting()
    await setMaxActive((await waitlistStatus()).active)
    expect(await claimSpot(id)).toBe("full")
    await setMaxActive((await waitlistStatus()).active + 1)
    expect(await claimSpot(id)).toBe("activated")
    expect(await claimSpot(id)).toBe("active")
    expect(await claimSpot(2147483000)).toBe("gone")
})

test("setMaxActive refuses -1 and 1.5", async () => {
    await expect(setMaxActive(-1)).rejects.toThrow()
    await expect(setMaxActive(1.5)).rejects.toThrow()
    expect((await waitlistStatus()).max).toBe(max)
})

test("a new user is activated when there is room", async () => {
    const id = await waiting()
    await setMaxActive((await waitlistStatus()).active + 1)
    expect(await activateNewUser(id)).toBe(true)
    expect(await isActive(id)).toBe(true)
})

test("a new user waits when full", async () => {
    const id = await waiting()
    await setMaxActive((await waitlistStatus()).active)
    expect(await activateNewUser(id)).toBe(false)
    expect(await isActive(id)).toBe(false)
})

test("a new user jumps the queue", async () => {
    const older = await waiting()
    const id = await waiting()
    await setMaxActive((await waitlistStatus()).active + 1)
    expect(await activateNewUser(id)).toBe(true)
    expect(await isActive(older)).toBe(false)
})

test("two signups for one spot", async () => {
    const [a, b] = [await waiting(), await waiting()]
    await setMaxActive((await waitlistStatus()).active + 1)
    expect((await Promise.all([activateNewUser(a), activateNewUser(b)])).sort()).toEqual([false, true])
})

// Through the real Google callback, with Google's token endpoint stubbed.
const googleLogin = async (email: string) => {
    const real = globalThis.fetch
    const secret = process.env.GOOGLE_CLIENT_SECRET
    process.env.GOOGLE_CLIENT_SECRET = "test"
    const claims = { iss: "https://accounts.google.com", aud: (await import("../config")).config.google.clientId, exp: Date.now() / 1000 + 600, email, email_verified: true }
    globalThis.fetch = (async () => Response.json({ id_token: `x.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.x` })) as unknown as typeof fetch
    try {
        const res = await app.request("/login?code=c&state=s", { headers: { cookie: "g_state=s" } })
        expect(res.status).toBe(302)
    } finally {
        globalThis.fetch = real
        if (secret === undefined) delete process.env.GOOGLE_CLIENT_SECRET
        else process.env.GOOGLE_CLIENT_SECRET = secret
    }
    const { user_id } = await db.selectFrom("users").select("user_id").where("email", "=", email).executeTakeFirstOrThrow()
    trackUser(user_id)
    return user_id
}
const email = () => `test-${crypto.randomUUID()}@example.invalid`

test("signing up with room makes the account active", async () => {
    await setMaxActive((await waitlistStatus()).active + 1)
    expect(await isActive(await googleLogin(email()))).toBe(true)
})

test("signing up when full waits, and logging in again activates nobody", async () => {
    await setMaxActive((await waitlistStatus()).active)
    const address = email()
    const id = await googleLogin(address)
    expect(await isActive(id)).toBe(false)
    await setMaxActive((await waitlistStatus()).active + 5)
    await googleLogin(address)
    expect(await isActive(id)).toBe(false)
})

test("a signup waits when full even while the migration's temporary default is on the column", async () => {
    await setMaxActive((await waitlistStatus()).active)
    await sql`ALTER TABLE users ALTER COLUMN activated_at SET DEFAULT now()`.execute(db)
    try {
        expect(await isActive(await googleLogin(email()))).toBe(false)
    } finally {
        await sql`ALTER TABLE users ALTER COLUMN activated_at DROP DEFAULT`.execute(db)
    }
})
