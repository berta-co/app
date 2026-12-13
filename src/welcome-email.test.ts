// The email every new account gets, in the language it signed up in.
import { afterEach, beforeEach, expect, setDefaultTimeout, test } from "bun:test"
import { db } from "../db"
import { config } from "../config"
import app from "./app"
import type { EmailInput } from "./email"
import { welcomeEmail } from "./email-templates"
import { trackUser, untagged } from "./test-util"
import { setMaxActive, waitlistStatus } from "./waitlist"
import { setWelcomeSender } from "./welcome"

setDefaultTimeout(60_000)

let sent: EmailInput[] = []
const realFetch = globalThis.fetch
const secret = process.env.GOOGLE_CLIENT_SECRET
let max = 0
beforeEach(async () => {
    sent = []
    max = (await waitlistStatus()).max
    process.env.GOOGLE_CLIENT_SECRET = "test-secret"
    setWelcomeSender(async (e) => void sent.push(untagged(e)))
})
afterEach(async () => {
    setWelcomeSender(null)
    globalThis.fetch = realFetch
    if (secret === undefined) delete process.env.GOOGLE_CLIENT_SECRET
    else process.env.GOOGLE_CLIENT_SECRET = secret
    await setMaxActive(max)
})

const googleLogin = async (email: string, lang: string) => {
    const claims = { iss: "https://accounts.google.com", aud: config.google.clientId, exp: Math.floor(Date.now() / 1000) + 600, email, email_verified: true }
    const id_token = `x.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.x`
    globalThis.fetch = (async () => Response.json({ id_token })) as unknown as typeof fetch
    await app.request("/login?code=c&state=s", { headers: { cookie: `g_state=s; lang=${lang}` } })
    globalThis.fetch = realFetch
    await new Promise((r) => setTimeout(r, 100))
    const user = await db.selectFrom("users").select("user_id").where("email", "=", email).executeTakeFirstOrThrow()
    trackUser(user.user_id)
}
const newEmail = () => `welcome-${crypto.randomUUID()}@example.com`

test("a new account gets one welcome email, in its language", async () => {
    await setMaxActive(1_000_000)
    const email = newEmail()
    await googleLogin(email, "he")
    await googleLogin(email, "he")
    expect(sent).toEqual([{ to: email, ...welcomeEmail("he", true) }])
    expect(sent[0]!.html).toContain('dir="rtl"')
    expect(sent[0]!.text).toContain("https://berta.co/he/dash#setup")
    expect(sent[0]!.text).toContain("במחשב")
})

test("a waitlisted account is told it waits", async () => {
    await setMaxActive(0)
    const email = newEmail()
    await googleLogin(email, "en")
    expect(sent).toEqual([{ to: email, ...welcomeEmail("en", false) }])
    expect(sent[0]!.subject).toContain("waitlist")
    expect(sent[0]!.text).toContain("https://berta.co/en/waitlist")
})

test("a new visitor with a Brazilian browser signs in to a Portuguese account", async () => {
    await setMaxActive(1_000_000)
    const email = newEmail()
    const claims = { iss: "https://accounts.google.com", aud: config.google.clientId, exp: Math.floor(Date.now() / 1000) + 600, email, email_verified: true }
    const id_token = `x.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.x`
    globalThis.fetch = (async () => Response.json({ id_token })) as unknown as typeof fetch
    // no `lang` cookie: the browser's language decides
    const res = await app.request("/login?code=c&state=s", { headers: { cookie: "g_state=s", "accept-language": "pt-BR,pt;q=0.9,en;q=0.8" } })
    globalThis.fetch = realFetch
    await new Promise((r) => setTimeout(r, 100))

    const user = await db.selectFrom("users").select(["user_id", "lang"]).where("email", "=", email).executeTakeFirstOrThrow()
    trackUser(user.user_id)
    expect([res.status, res.headers.get("location")]).toEqual([302, "/pt/dash"])
    expect(user.lang).toBe("pt")
    const template = await db.selectFrom("templates").select(["name", "lang"]).where("user_id", "=", user.user_id).executeTakeFirstOrThrow()
    expect(template).toEqual({ name: "Boas-vindas", lang: "pt" })
    expect(sent).toEqual([{ to: email, ...welcomeEmail("pt", true) }])
    expect(sent[0]!.html).toContain('<html lang="pt" dir="ltr">')
    expect(sent[0]!.text).toContain("https://berta.co/pt/dash#setup")
})
