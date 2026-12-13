// The user's language is stored, and every email to them is written in it.
import { expect, setDefaultTimeout, test } from "bun:test"
import { db } from "../db"
import app from "./app"
import { inviteEmail, deviceLoggedOutEmail, outOfCreditsEmail, reminderEmail, runwayEmail, welcomeEmail } from "./email-templates"
import { LANGS } from "./i18n/langs"
import { cookieFor, makeUser } from "./test-util"

setDefaultTimeout(60_000)

const langOf = async (user_id: number) => (await db.selectFrom("users").select("lang").where("user_id", "=", user_id).executeTakeFirstOrThrow()).lang

test("opening the dashboard stores its language", async () => {
    const u = await makeUser()
    expect(await langOf(u.user_id)).toBe("en")
    await app.request("/he/dash", { headers: { cookie: cookieFor(u.user_id) } })
    expect(await langOf(u.user_id)).toBe("he")
    await app.request("/en/dash", { headers: { cookie: cookieFor(u.user_id) } })
    expect(await langOf(u.user_id)).toBe("en")
})

test("a waitlisted user's language is stored too", async () => {
    const u = await makeUser({ active: false })
    await app.request("/he/dash", { headers: { cookie: cookieFor(u.user_id) } })
    expect(await langOf(u.user_id)).toBe("he")
})

test("the database takes every supported language", async () => {
    const u = await makeUser()
    for (const lang of LANGS) {
        await app.request(`/${lang}/dash`, { headers: { cookie: cookieFor(u.user_id) } })
        expect(await langOf(u.user_id)).toBe(lang)
    }
})

test("every email has Spanish words, links to the Spanish dashboard and escapes names", () => {
    const emails = [
        { e: welcomeEmail("es", true), href: "https://berta.co/es/dash#setup" },
        { e: welcomeEmail("es", false), href: "https://berta.co/es/waitlist" },
        { e: runwayEmail("es", 7, 12), href: "https://berta.co/es/dash#usage" },
        { e: outOfCreditsEmail("es"), href: "https://berta.co/es/dash#usage" },
        { e: deviceLoggedOutEmail("es", "<b>x</b>"), href: "https://berta.co/es/dash#setup" },
        { e: inviteEmail("es", "https://berta.co/activate/1.x"), href: "https://berta.co/activate/1.x" },
        ...(["pair", "contacts", "schedule", "app", "questionnaire", "test"] as const).map((step) => ({ e: reminderEmail("es", step, "https://berta.co/unsubscribe/t"), href: "https://berta.co/es/dash" })),
    ]
    for (const { e, href } of emails) {
        expect(e.html).toContain('<html lang="es" dir="ltr">')
        expect(e.html).not.toContain("<b>x</b>")
        expect(e.text).toContain(href)
    }
})

test("every email has Portuguese words and links to the Portuguese dashboard", () => {
    const emails = [
        { e: welcomeEmail("pt", true), href: "https://berta.co/pt/dash#setup" },
        { e: runwayEmail("pt", 7, 12), href: "https://berta.co/pt/dash#usage" },
        { e: outOfCreditsEmail("pt"), href: "https://berta.co/pt/dash#usage" },
        { e: deviceLoggedOutEmail("pt", "<b>x</b>"), href: "https://berta.co/pt/dash#setup" },
        { e: inviteEmail("pt", "https://berta.co/activate/1.x"), href: "https://berta.co/activate/1.x" },
        ...(["pair", "contacts", "schedule", "app", "questionnaire", "test"] as const).map((step) => ({ e: reminderEmail("pt", step, "https://berta.co/unsubscribe/t"), href: "https://berta.co/pt/dash" })),
    ]
    for (const { e, href } of emails) {
        expect(e.html).toContain('<html lang="pt" dir="ltr">')
        expect(e.html).not.toContain("<b>x</b>")
        expect(e.text).toContain(href)
    }
})

test("account emails are written in Hebrew for a Hebrew user", () => {
    const emails = [
        { e: runwayEmail("he", 7, 12), href: "https://berta.co/he/dash#usage" },
        { e: outOfCreditsEmail("he"), href: "https://berta.co/he/dash#usage" },
        { e: deviceLoggedOutEmail("he", "<b>x</b>"), href: "https://berta.co/he/dash#setup" },
        { e: inviteEmail("he", "https://berta.co/activate/1.x"), href: "https://berta.co/activate/1.x" },
    ]
    for (const { e, href } of emails) {
        expect(e.subject).toMatch(/[א-ת]/)
        expect(e.html).toContain('dir="rtl"')
        expect(e.html).not.toContain("<b>x</b>")
        expect(e.text).toContain(href)
    }
})

test("a reminder link carries the utm tags before the hash", () => {
    const e = reminderEmail("en", "pair", "https://berta.co/unsubscribe/t")
    expect(e.text).toContain("https://berta.co/en/dash?utm_source=email&utm_medium=reminder&utm_campaign=pair#setup")
    expect(e.html).toContain("utm_campaign=pair#setup")
})

test("the onboarding reminders link to /dash with only the utm tags, in every language", () => {
    for (const lang of ["en", "he", "es", "pt"] as const)
        for (const step of ["questionnaire", "test"] as const) {
            const e = reminderEmail(lang, step, "https://berta.co/unsubscribe/t")
            expect(e.text).toContain(`https://berta.co/${lang}/dash?utm_source=email&utm_medium=reminder&utm_campaign=${step}\n`)
            expect(e.html).toContain(`utm_campaign=${step}"`)
            expect(e.subject.length).toBeGreaterThan(5)
        }
})
