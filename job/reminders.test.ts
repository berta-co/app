// The onboarding reminder emails: who is due for which one, in which language, and the opt-out.
import { expect, setDefaultTimeout, test } from "bun:test"
import { db } from "../db"
import type { EmailInput, SendResult } from "../src/email"
import { EmailKind } from "../src/funnel"
import { OnboardingStep } from "../src/onboarding"
import { REMINDER_TRIES } from "../src/limits"
import { bearerFor, makeUser, quietConsole, spendCredits, untagged } from "../src/test-util"
import { ReminderEmail, sendReminders } from "./reminders"

// What the expected failures here log is kept out of the test output.
quietConsole()

setDefaultTimeout(60_000)

const DAY = 86_400_000
const ago = (days: number) => new Date(Date.now() - days * DAY)

/** The job sends in batches: a one-email function is run on each email of the batch (a throw is that email's failure). */
const many = (send: (e: EmailInput) => Promise<{ id: string } | void>) => (emails: EmailInput[]) =>
    Promise.all(
        emails.map(async (e): Promise<SendResult> => {
            try {
                return { id: (await send(e))?.id ?? "re_test" }
            } catch (err) {
                return { error: err instanceof Error ? err.message : String(err) }
            }
        }),
    )

/** A user activated `activated` days ago; each other stage exists only when its age in days is given. */
async function makeAt(o: { activated?: number; paired?: number; contacts?: number; schedules?: number; app?: boolean; lang?: "en" | "he" | "es" | "pt"; steps?: Record<number, number>; done?: boolean } = {}) {
    const { user_id } = await makeUser()
    const { email } = await db.updateTable("users").set({ activated_at: ago(o.activated ?? 30), lang: o.lang ?? "en" }).where("user_id", "=", user_id).returning("email").executeTakeFirstOrThrow()
    if (o.paired !== undefined) {
        const d = await db.insertInto("devices").values({ user_id, name: "d", paired: true, paired_at: ago(o.paired) }).returning("device_id").executeTakeFirstOrThrow()
        if (o.contacts !== undefined) {
            const c = await db.insertInto("contacts").values({ user_id, first_name: "Ann", phone: "972500000001", created_at: ago(o.contacts) }).returning("contact_id").executeTakeFirstOrThrow()
            if (o.schedules !== undefined) {
                const t = await db.insertInto("templates").values({ user_id, name: "t", body: "Hi", lang: "en" }).returning("template_id").executeTakeFirstOrThrow()
                await db.insertInto("schedules").values({ user_id, device_id: d.device_id, contact_id: c.contact_id, template_id: t.template_id, dtstart: new Date(), rrule: "FREQ=YEARLY", created_at: ago(o.schedules) }).execute()
            }
        }
    }
    // Onboarding rows: `steps` maps a step to its age in days. A paired user has finished the onboarding unless `done` is false.
    for (const [step, age] of Object.entries(o.steps ?? {})) await db.insertInto("onboarding_steps").values({ user_id, step: Number(step), at: ago(age) }).execute()
    if (o.done ?? (o.paired !== undefined && !o.steps)) await db.insertInto("onboarding_steps").values({ user_id, step: OnboardingStep.Done }).execute()
    if (o.app) await bearerFor(user_id)
    return { user_id, email }
}

/** Runs the job and returns the emails it sent to this user. */
async function run(u: { email: string }, now = new Date()) {
    const sent: EmailInput[] = []
    await sendReminders(now, { sendMany: many(async (e) => void sent.push(untagged(e))), pauseMs: 0 })
    return sent.filter((e) => e.to === u.email)
}
const typesOf = async (user_id: number) => (await db.selectFrom("emails").select("type").where("user_id", "=", user_id).where("sent_at", "is not", null).orderBy("type").execute()).map((r) => r.type)

test("a day after the questionnaire without a paired device: pair your device, once", async () => {
    const u = await makeAt({ activated: 5, steps: { [OnboardingStep.Questionnaire]: 1.1 } })
    const [e, ...rest] = await run(u)
    expect(rest).toEqual([])
    expect(e!.subject).toContain("Pair your device")
    expect(e!.text).toContain("https://berta.co/en/dash?utm_source=email&utm_medium=reminder&utm_campaign=pair#setup")
    expect(await typesOf(u.user_id)).toEqual([ReminderEmail.PairDevice])
    expect(await run(u)).toEqual([])
})

test("nothing before the delay, long after it, or on the waitlist", async () => {
    const early = await makeAt({ activated: 0.9 })
    const old = await makeAt({ activated: 20 })
    const waiting = await makeAt()
    await db.updateTable("users").set({ activated_at: null }).where("user_id", "=", waiting.user_id).execute()
    for (const u of [early, old, waiting]) expect(await run(u)).toEqual([])
})

test("a device that was paired and logged out gets no pairing reminder", async () => {
    const u = await makeAt({ activated: 2, paired: 1.5 })
    await db.updateTable("devices").set({ paired: false }).where("user_id", "=", u.user_id).execute()
    expect(await run(u)).toEqual([])
})

test("a day after pairing without contacts: add contacts", async () => {
    expect(await run(await makeAt({ paired: 0.9 }))).toEqual([])
    const u = await makeAt({ paired: 1.1 })
    const sent = await run(u)
    expect(sent).toHaveLength(1)
    expect(sent[0]!.text).toContain("https://berta.co/en/dash?utm_source=email&utm_medium=reminder&utm_campaign=contacts#contacts")
    expect(await typesOf(u.user_id)).toEqual([ReminderEmail.AddContacts])
})

test("a day after the first contact without schedules: create a schedule", async () => {
    expect(await run(await makeAt({ paired: 3, contacts: 0.9 }))).toEqual([])
    const u = await makeAt({ paired: 3, contacts: 1.1 })
    const sent = await run(u)
    expect(sent).toHaveLength(1)
    expect(sent[0]!.text).toContain("https://berta.co/en/dash?utm_source=email&utm_medium=reminder&utm_campaign=schedule#scheduling")
    expect(await typesOf(u.user_id)).toEqual([ReminderEmail.CreateSchedule])
})

test("a week after the first schedule without a connected app: connect an app", async () => {
    expect(await run(await makeAt({ paired: 20, contacts: 20, schedules: 6.9 }))).toEqual([])
    expect(await run(await makeAt({ paired: 20, contacts: 20, schedules: 7.1, app: true }))).toEqual([])
    const u = await makeAt({ paired: 20, contacts: 20, schedules: 7.1 })
    const sent = await run(u)
    expect(sent).toHaveLength(1)
    expect(sent[0]!.text).toContain("https://berta.co/en/dash?utm_source=email&utm_medium=reminder&utm_campaign=app#setup")
    expect(await typesOf(u.user_id)).toEqual([ReminderEmail.ConnectApp])
})

test("rows from before the feature (dated 1970) never count", async () => {
    const u = await makeAt({ paired: 30 })
    await db.updateTable("devices").set({ paired_at: new Date(0) }).where("user_id", "=", u.user_id).execute()
    expect(await run(u)).toEqual([])
})

test("in the user's language, with a working opt-out link and one-click headers", async () => {
    const u = await makeAt({ activated: 5, lang: "he", steps: { [OnboardingStep.Questionnaire]: 1.1 } })
    const [e] = await run(u)
    expect(e!.html).toContain('dir="rtl"')
    expect(e!.text).toContain("https://berta.co/he/dash?utm_source=email&utm_medium=reminder&utm_campaign=pair#setup")
    const url = /<(https:\/\/berta\.co\/unsubscribe\/[^>]+)>/.exec(e!.headers!["List-Unsubscribe"]!)![1]!
    expect(e!.headers!["List-Unsubscribe-Post"]).toBe("List-Unsubscribe=One-Click")
    expect(e!.text).toContain(url)
    expect(e!.html).toContain(url)
})

test("an opted-out user gets nothing", async () => {
    const u = await makeAt({ activated: 1.1 })
    await db.updateTable("users").set({ email_opt_out_at: new Date() }).where("user_id", "=", u.user_id).execute()
    expect(await run(u)).toEqual([])
})

test("a failed send is retried later, a limited number of times", async () => {
    const u = await makeAt({ activated: 1.1 })
    let tries = 0
    const fail = async (e: EmailInput) => {
        if (e.to !== u.email) return
        tries++
        throw new Error("boom")
    }
    const now = Date.now()
    for (let i = 0; i < REMINDER_TRIES + 2; i++) await sendReminders(new Date(now + i * 3_600_000), { sendMany: many(fail), pauseMs: 0 })
    expect(tries).toBe(REMINDER_TRIES)
    expect(await typesOf(u.user_id)).toEqual([])
})

test("two runs at once send once", async () => {
    const u = await makeAt({ activated: 1.1 })
    const sent: string[] = []
    const send = async (e: EmailInput) => void (e.to === u.email && sent.push(e.to))
    const now = new Date()
    await Promise.all([sendReminders(now, { sendMany: many(send), pauseMs: 0 }), sendReminders(now, { sendMany: many(send), pauseMs: 0 })])
    expect(sent).toHaveLength(1)
})

test("two days after the first sent message: refer a friend, once, to users who sent one", async () => {
    const sender = await makeAt({ activated: 30, paired: 29 })
    await spendCredits(sender.user_id, 1, ago(2.1))
    const silent = await makeAt({ activated: 30, paired: 29 })
    const recent = await makeAt({ activated: 30, paired: 29 })
    await spendCredits(recent.user_id, 1, ago(1))
    const [e, ...rest] = (await run(sender)).filter((m) => m.subject.includes("free credits"))
    expect(rest).toEqual([])
    expect(e!.text).toContain("https://berta.co/en/dash?utm_source=email&utm_medium=reminder&utm_campaign=referral#referral")
    expect(e!.text).toContain("/unsubscribe/")
    expect(await typesOf(sender.user_id)).toContain(ReminderEmail.Referral)
    expect((await run(sender)).filter((m) => m.subject.includes("free credits"))).toEqual([])
    for (const u of [silent, recent]) expect((await run(u)).filter((m) => m.subject.includes("free credits"))).toEqual([])
})

test("the referral email waits up to 30 days, not longer, and skips opted-out users", async () => {
    const month = await makeAt({ activated: 90, paired: 89 })
    await spendCredits(month.user_id, 1, ago(25))
    const old = await makeAt({ activated: 90, paired: 89 })
    await spendCredits(old.user_id, 1, ago(40))
    const out = await makeAt({ activated: 90, paired: 89 })
    await spendCredits(out.user_id, 1, ago(3))
    await db.updateTable("users").set({ email_opt_out_at: new Date() }).where("user_id", "=", out.user_id).execute()
    expect((await run(month)).some((m) => m.subject.includes("free credits"))).toBe(true)
    for (const u of [old, out]) expect((await run(u)).some((m) => m.subject.includes("free credits"))).toBe(false)
})

test("a day after signup without the questionnaire: answer it, once, in the user's language, with the opt-out", async () => {
    expect(await run(await makeAt({ activated: 0.9 }))).toEqual([])
    const u = await makeAt({ activated: 1.1, lang: "es" })
    const [e, ...rest] = await run(u)
    expect(rest).toEqual([])
    expect(e!.subject).toContain("preguntas")
    expect(e!.text).toContain("https://berta.co/es/dash?utm_source=email&utm_medium=reminder&utm_campaign=questionnaire\n")
    expect(e!.text).toContain("/unsubscribe/")
    expect(e!.headers?.["List-Unsubscribe-Post"]).toBe("List-Unsubscribe=One-Click")
    expect(await typesOf(u.user_id)).toEqual([ReminderEmail.OnboardingQuestionnaire])
    expect(await run(u)).toEqual([])
})

test("an opted-out user gets no onboarding reminder", async () => {
    const u = await makeAt({ paired: 1.1, done: false })
    await db.updateTable("users").set({ email_opt_out_at: new Date() }).where("user_id", "=", u.user_id).execute()
    expect(await run(u)).toEqual([])
    const v = await makeAt({ paired: 3, done: false, steps: { [OnboardingStep.Questionnaire]: 1.1 } })
    await db.updateTable("users").set({ email_opt_out_at: new Date() }).where("user_id", "=", v.user_id).execute()
    expect(await run(v)).toEqual([])
})

test("a day after pairing without a test message: send one", async () => {
    for (const step of [OnboardingStep.Questionnaire, OnboardingStep.QuestionnaireSkipped]) {
        const u = await makeAt({ paired: 1.1, steps: { [step]: 3 } })
        const [e, ...rest] = await run(u)
        expect(rest).toEqual([])
        expect(e!.text).toContain("https://berta.co/en/dash?utm_source=email&utm_medium=reminder&utm_campaign=test\n")
        expect(await typesOf(u.user_id)).toEqual([ReminderEmail.OnboardingTest])
        expect(await run(u)).toEqual([])
    }
    expect(await run(await makeAt({ paired: 0.5, steps: { [OnboardingStep.Questionnaire]: 3 } }))).toEqual([])
    for (const step of [OnboardingStep.TestSent, OnboardingStep.TestSkipped]) {
        expect(await run(await makeAt({ paired: 3, steps: { [OnboardingStep.Questionnaire]: 1.1, [step]: 1 } }))).toEqual([])
    }
})

test("a user who finished the onboarding gets neither onboarding reminder", async () => {
    const onboarding = async (u: { email: string }) => (await run(u)).filter((e) => /campaign=(questionnaire|test)/.test(e.text ?? ""))
    expect(await onboarding(await makeAt({ paired: 3, steps: { [OnboardingStep.QuestionnaireSkipped]: 1.1 }, done: true }))).toEqual([])
    expect(await onboarding(await makeAt({ paired: 3, done: true }))).toEqual([])
})

test("a user still in onboarding gets no schedule reminder; once done they do", async () => {
    expect(await run(await makeAt({ paired: 3, contacts: 1.5, done: false, steps: { [OnboardingStep.TestSent]: 1, [OnboardingStep.Questionnaire]: 2 } }))).toEqual([])
    const u = await makeAt({ paired: 3, contacts: 1.5, done: true })
    const [e] = await run(u)
    expect(e!.text).toContain("utm_campaign=schedule#scheduling")
})

test("a user who never paired still gets the pair reminder", async () => {
    const [e] = await run(await makeAt({ activated: 5, steps: { [OnboardingStep.Questionnaire]: 1.1 } }))
    expect(e!.text).toContain("utm_campaign=pair#setup")
})

test("the phone email waits for a daily number, then goes once to never-paired accounts, in their language", async () => {
    const yes = await makeAt({ lang: "es" })
    const no = await makeAt({ paired: 3 })
    await db.updateTable("users").set({ created_at: ago(30) }).where("user_id", "in", [yes.user_id, no.user_id]).execute()
    const phone = async (u: { email: string }) => (await run(u)).filter((e) => e.text.includes("utm_campaign=phone"))

    expect(await phone(yes)).toHaveLength(0)
    await db.insertInto("email_limits").values({ kind: EmailKind.PhoneReady, per_day: 100_000 }).execute()
    const sent = await phone(yes)
    expect(sent).toHaveLength(1)
    expect(sent[0]!.subject).toBe("Ahora puedes configurar berta.co desde tu teléfono")
    expect(sent[0]!.headers!["List-Unsubscribe"]).toContain("/unsubscribe/")
    expect(await typesOf(yes.user_id)).toContain(ReminderEmail.PhoneReady)
    expect(await phone(yes)).toHaveLength(0)
    expect(await typesOf(no.user_id)).not.toContain(ReminderEmail.PhoneReady)
    await db.deleteFrom("email_limits").execute()
})

test("no reminder to an address that bounced lately; it stays unclaimed", async () => {
    const held = await makeAt({ steps: { [OnboardingStep.Questionnaire]: 2 } })
    const other = await makeAt({ steps: { [OnboardingStep.Questionnaire]: 2 } })
    const sent: string[] = []
    await sendReminders(new Date(), { sendMany: many(async (e) => void sent.push(e.to)), pauseMs: 0, bounced: async () => new Set([held.email.toLowerCase()]) })
    expect(sent).toContain(other.email)
    expect(sent).not.toContain(held.email)
    expect(await db.selectFrom("emails").select("type").where("user_id", "=", held.user_id).execute()).toEqual([])
})

test("when the bounces cannot be read, reminders still go out", async () => {
    const u = await makeAt({ steps: { [OnboardingStep.Questionnaire]: 2 } })
    const sent: string[] = []
    await sendReminders(new Date(), { sendMany: many(async (e) => void sent.push(e.to)), pauseMs: 0, bounced: () => Promise.reject(new Error("Resend 500")) })
    expect(sent).toContain(u.email)
})
