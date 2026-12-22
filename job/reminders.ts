// Onboarding reminder emails: a user who stopped before the next step is told about it, once per step and in their
// language: pair a device, add contacts, create a schedule, connect an app; the onboarding questionnaire and test message; and, after the first message was sent, refer friends. They are promotional, so each carries an
// opt-out link (src/unsubscribe.ts) and an opted-out user gets none. DigitalOcean runs this hourly (app.yml); `bun job/reminders.ts`
// runs it at once. At most one setup step applies to a user at a time; the referral one comes on top.
import { GREETING_WANTS } from "../src/greeting-options"
import { sql, type RawBuilder } from "kysely"
import { db } from "../db"
import { bounceHold } from "../src/bounces"
import { reportError } from "../src/discord"
import { sendEmails, type EmailInput, type SendResult } from "../src/email"
import { emailBudget } from "../src/email-limits"
import { reminderEmail, type Reminder } from "../src/email-templates"
import { EmailKind, logEmail, tagEmail } from "../src/funnel"
import type { Lang } from "../src/i18n"
import { OnboardingStep } from "../src/onboarding"
import { REFERRAL_EMAIL_WINDOW_DAYS, REMINDER_DELAY_DAYS, REMINDER_RETRY_MS, REMINDER_TRIES, REMINDER_WINDOW_DAYS } from "../src/limits"
import { unsubscribeUrl } from "../src/unsubscribe"
import { runJob } from "../src/job"

/** App-level enum stored in `emails.type` (smallint). Never renumber; only append. */
export const ReminderEmail = { PairDevice: 1, AddContacts: 2, CreateSchedule: 3, ConnectApp: 4, Referral: 5, OnboardingQuestionnaire: 6, OnboardingTest: 7, PhoneReady: 8 } as const

/** The reminders with a delay after the step before; `phone` has none (`duePhone`). */
type Step = Exclude<Reminder, "phone">

/** Accounts made from then on never saw the read-only phone dashboard. */
const PHONE_BEFORE = new Date("2026-12-14T00:00:00Z")

const TYPES: Record<Reminder, number> = {
    pair: ReminderEmail.PairDevice,
    contacts: ReminderEmail.AddContacts,
    schedule: ReminderEmail.CreateSchedule,
    app: ReminderEmail.ConnectApp,
    referral: ReminderEmail.Referral,
    questionnaire: ReminderEmail.OnboardingQuestionnaire,
    test: ReminderEmail.OnboardingTest,
    phone: ReminderEmail.PhoneReady,
}

const KINDS: Record<Reminder, number> = {
    pair: EmailKind.Pair,
    contacts: EmailKind.Contacts,
    schedule: EmailKind.Schedule,
    app: EmailKind.App,
    referral: EmailKind.Referral,
    questionnaire: EmailKind.Questionnaire,
    test: EmailKind.Test,
    phone: EmailKind.PhoneReady,
}

type Due = { user_id: number; email: string; lang: Lang }

const DAY_MS = 86_400_000

const unsent = (step: Reminder) => sql`not exists (select 1 from emails e where e.user_id = u.user_id and e.type = ${TYPES[step]} and (e.sent_at is not null or e.tries >= ${REMINDER_TRIES}))`

/** "You can now set up from your phone", once, to accounts that never paired while that needed a computer. */
async function duePhone(before = PHONE_BEFORE): Promise<Due[]> {
    const { rows } = await sql<Due>`
        select u.user_id, u.email, u.lang from users u
        where u.activated_at is not null and u.email_opt_out_at is null and u.created_at < ${before}
          and not exists (select 1 from devices d where d.user_id = u.user_id and (d.paired or d.paired_at is not null))
          and ${unsent("phone")}
        order by u.user_id
    `.execute(db)
    return rows
}

/**
 * The users whose reminder is due: the previous step (`since`) is between its delay and the window past it, the step
 * itself is still `missing`, and the email was neither sent nor given up on.
 */
async function due(step: Step, now: Date): Promise<Due[]> {
    const paired = sql`exists (select 1 from devices d where d.user_id = u.user_id and d.paired)`
    const contacts = sql`exists (select 1 from contacts c where c.user_id = u.user_id)`
    const schedules = sql`(exists (select 1 from schedules s where s.user_id = u.user_id) or exists (select 1 from group_schedules g where g.user_id = u.user_id))`
    const step_ = (...steps: number[]) => sql`exists (select 1 from onboarding_steps o where o.user_id = u.user_id and o.step in (${sql.join(steps)}))`
    const questionnaireDone = step_(OnboardingStep.Questionnaire, OnboardingStep.QuestionnaireSkipped)
    const testDone = step_(OnboardingStep.TestSent, OnboardingStep.TestSkipped)
    // Users still in onboarding get the onboarding emails only.
    const finished = step_(OnboardingStep.Done)
    // Who wants greetings gets the greeting step instead of the test message (src/greetings.ts).
    const greeter = sql`exists (select 1 from onboarding_answers a where a.user_id = u.user_id and a.question = 'want' and jsonb_exists_any(a.answer -> 'options', array[${sql.join(GREETING_WANTS)}]))`
    const apps = sql`exists (select 1 from oauth_tokens t where t.user_id = u.user_id)`
    const rules: Record<Step, { since: RawBuilder<unknown>; missing: RawBuilder<unknown> }> = {
        // The questionnaire comes first, then the pairing. Never paired: a device that was logged out has its own email (src/device-alerts.ts).
        pair: { since: sql`(select min(o.at) from onboarding_steps o where o.user_id = u.user_id and o.step in (${sql.join([OnboardingStep.Questionnaire, OnboardingStep.QuestionnaireSkipped])}))`, missing: sql`${questionnaireDone} and not ${paired} and not exists (select 1 from devices d where d.user_id = u.user_id and d.paired_at is not null)` },
        // The dashboard shows the onboarding until a device is paired, so the later steps ask for one.
        contacts: { since: sql`(select min(d.paired_at) from devices d where d.user_id = u.user_id)`, missing: sql`${finished} and ${paired} and not ${contacts}` },
        schedule: { since: sql`(select min(c.created_at) from contacts c where c.user_id = u.user_id)`, missing: sql`${finished} and ${paired} and not ${schedules}` },
        app: { since: sql`least((select min(s.created_at) from schedules s where s.user_id = u.user_id), (select min(g.created_at) from group_schedules g where g.user_id = u.user_id))`, missing: sql`${finished} and ${paired} and not ${apps}` },
        questionnaire: { since: sql`u.activated_at`, missing: sql`not ${finished} and not ${questionnaireDone}` },
        test: { since: sql`(select min(d.paired_at) from devices d where d.user_id = u.user_id)`, missing: sql`not ${finished} and ${paired} and not ${testDone} and not ${greeter}` },
        // The first message that went out: a user who can refer friends (src/referrals.ts) hears of it, whatever else they did.
        referral: { since: sql`(select min(s.created_at) from sent s where s.user_id = u.user_id and s.status = 'sent')`, missing: sql`true` },
    }
    const { since, missing } = rules[step]
    const latest = new Date(now.getTime() - REMINDER_DELAY_DAYS[step] * DAY_MS)
    const earliest = new Date(latest.getTime() - (step === "referral" ? REFERRAL_EMAIL_WINDOW_DAYS : REMINDER_WINDOW_DAYS) * DAY_MS)
    const { rows } = await sql<Due>`
        select u.user_id, u.email, u.lang from users u
        where u.activated_at is not null and u.email_opt_out_at is null
          and ${since} <= ${latest} and ${since} > ${earliest}
          and ${missing}
          and ${unsent(step)}
        order by ${since}, u.user_id
    `.execute(db)
    return rows
}

const dueFor = (step: Reminder, now: Date) => (step === "phone" ? duePhone() : due(step, now))

/** How many of each reminder are due now, by EmailKind (/admin/emails). */
export async function pendingReminders(now = new Date()): Promise<Map<number, number>> {
    const steps = Object.keys(TYPES) as Reminder[]
    const counts: [number, number][] = []
    for (const step of steps) counts.push([KINDS[step], (await dueFor(step, now)).length])
    return new Map(counts)
}

/** Takes the right to send this email now: false when another run holds it, or the last try was too recent. */
async function claim(user_id: number, type: number, now: Date): Promise<boolean> {
    const retryable = new Date(now.getTime() - REMINDER_RETRY_MS)
    const row = await db
        .insertInto("emails")
        .values({ user_id, type, claimed_at: now })
        .onConflict((oc) =>
            oc
                .columns(["user_id", "type"])
                .doUpdateSet({ tries: sql<number>`emails.tries + 1`, claimed_at: now })
                .where("emails.sent_at", "is", null)
                .where("emails.tries", "<", REMINDER_TRIES)
                .where("emails.claimed_at", "<=", retryable),
        )
        .returning("user_id")
        .executeTakeFirst()
    return !!row
}

type Options = { sendMany?: (emails: EmailInput[]) => Promise<SendResult[]>; pauseMs?: number; bounced?: () => Promise<Set<string>> }

export async function sendReminders(now = new Date(), opts: Options = {}): Promise<{ sent: number; failed: number }> {
    // Tests inject `sendMany`; otherwise nothing is claimed or sent under `bun test`.
    const sendMany = opts.sendMany ?? (process.env.NODE_ENV === "test" ? null : (emails: EmailInput[]) => sendEmails(emails, opts.pauseMs))
    const result = { sent: 0, failed: 0 }
    if (!sendMany) return result
    // Everything due is claimed first, then sent in Resend batches (src/email.ts) rather than one call per email.
    const claimed: { user_id: number; type: number; kind: number; token: string; email: EmailInput }[] = []
    const take = await emailBudget(now)
    const held = await bounceHold(now, opts.bounced)
    for (const step of Object.keys(TYPES) as Reminder[]) {
        const type = TYPES[step]
        for (const user of await dueFor(step, now)) {
            if (held(user.email)) continue
            // No room today: it stays due (a step's reminder only until its window ends).
            if (!take(KINDS[step])) break
            if (!(await claim(user.user_id, type, now))) continue
            const url = unsubscribeUrl(user.user_id)
            const { email, token } = tagEmail({ to: user.email, ...reminderEmail(user.lang, step, url), headers: { "List-Unsubscribe": `<${url}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" } })
            claimed.push({ user_id: user.user_id, type, kind: KINDS[step], token, email })
        }
    }
    if (claimed.length === 0) return result
    const results = await sendMany(claimed.map((c) => c.email)).catch((e): SendResult[] => claimed.map(() => ({ error: e instanceof Error ? e.message : String(e) })))
    for (const [i, c] of claimed.entries()) {
        const r = results[i]
        if (r && "id" in r) {
            await db.updateTable("emails").set({ sent_at: now }).where("user_id", "=", c.user_id).where("type", "=", c.type).execute()
            await logEmail(c.user_id, c.kind, c.token, now)
            result.sent++
        } else {
            const error = r && "error" in r ? r.error : "no result"
            console.error(`reminders: email to user #${c.user_id} failed:`, error)
            reportError("reminder email", new Error(error))
            result.failed++
        }
    }
    return result
}

if (import.meta.main) await runJob("reminders", () => sendReminders())
