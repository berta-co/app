// The numbers of /admin/emails: per kind of email, how many wait to go out and how many went.
import { sql, type RawBuilder } from "kysely"
import { db } from "../db"
import { due as dueSurveys } from "../job/surveys"
import { pendingReminders, ReminderEmail } from "../job/reminders"
import { emailLimits, PACED_KINDS, sentToday } from "./email-limits"
import { EmailKind } from "./funnel"
import { EMAIL_TRIES } from "./limits"
import { Notification } from "./notifications"

const NAMES: Record<number, string> = {
    [EmailKind.Welcome]: "Welcome",
    [EmailKind.Invite]: "Waitlist invitation",
    [EmailKind.Questionnaire]: "Answer the questions",
    [EmailKind.Pair]: "Pair a phone",
    [EmailKind.Test]: "Send a test",
    [EmailKind.Contacts]: "Add contacts",
    [EmailKind.Schedule]: "Create a schedule",
    [EmailKind.LoggedOut]: "Phone logged out",
    [EmailKind.App]: "Connect an app",
    [EmailKind.Referral]: "Refer a friend",
    [EmailKind.Survey]: "Survey invitation",
    [EmailKind.Runway]: "Credits running out",
    [EmailKind.OutOfCredits]: "Out of credits",
    [EmailKind.PhoneReady]: "Set up from your phone",
}

export type EmailRow = {
    kind: number
    name: string
    /** Waiting to go out now; null for emails sent the moment something happens. */
    pending: number | null
    today: number
    total: number
    /** Whether it can be held back, and the limit it has (null = none). */
    paced: boolean
    limit: number | null
}

/** `select key, count(*) as n` as a map. */
async function counts(query: RawBuilder<{ key: number; n: string }>): Promise<Map<number, number>> {
    const { rows } = await query.execute(db)
    return new Map(rows.map((r) => [Number(r.key), Number(r.n)]))
}

export async function emailStats(now = new Date()): Promise<EmailRow[]> {
    const [limits, today, reminders, surveys, reminded, notified, pendingNotices, logged, invited, surveyed] = await Promise.all([
        emailLimits(),
        sentToday(now),
        pendingReminders(now),
        dueSurveys(now),
        counts(sql`select type as key, count(*) as n from emails where sent_at is not null group by type`),
        counts(sql`select type as key, count(*) as n from notifications where type = ${Notification.Welcome} or sent_at is not null group by type`),
        counts(sql`select type as key, count(*) as n from notifications where data is not null and sent_at is null and tries < ${EMAIL_TRIES} group by type`),
        counts(sql`select kind as key, count(*) as n from email_sends group by kind`),
        sql<{ sent: string; waiting: string }>`select count(*) filter (where invite_sent) as sent, count(*) filter (where activated_at is null and not invite_sent) as waiting from users`.execute(db),
        sql<{ n: string }>`select count(*) as n from survey_invites where sent_at is not null`.execute(db),
    ])
    const reminderTypes: Record<number, number> = {
        [EmailKind.Questionnaire]: ReminderEmail.OnboardingQuestionnaire,
        [EmailKind.Pair]: ReminderEmail.PairDevice,
        [EmailKind.Test]: ReminderEmail.OnboardingTest,
        [EmailKind.Contacts]: ReminderEmail.AddContacts,
        [EmailKind.Schedule]: ReminderEmail.CreateSchedule,
        [EmailKind.App]: ReminderEmail.ConnectApp,
        [EmailKind.Referral]: ReminderEmail.Referral,
        [EmailKind.PhoneReady]: ReminderEmail.PhoneReady,
    }
    const notices: Record<number, number> = { [EmailKind.LoggedOut]: Notification.DeviceLoggedOut, [EmailKind.OutOfCredits]: Notification.OutOfCredits }
    const pending = (kind: number) => {
        if (kind === EmailKind.Invite) return Number(invited.rows[0]!.waiting)
        if (kind === EmailKind.Survey) return surveys.length
        if (kind in notices) return pendingNotices.get(notices[kind]!) ?? 0
        return reminders.get(kind) ?? null
    }
    const total = (kind: number) => {
        if (kind === EmailKind.Invite) return Number(invited.rows[0]!.sent)
        if (kind === EmailKind.Survey) return Number(surveyed.rows[0]!.n)
        if (kind === EmailKind.Welcome) return notified.get(Notification.Welcome) ?? 0
        if (kind in notices) return notified.get(notices[kind]!) ?? 0
        if (kind in reminderTypes) return reminded.get(reminderTypes[kind]!) ?? 0
        return logged.get(kind) ?? 0
    }
    return Object.values(EmailKind).map((kind) => ({
        kind,
        name: NAMES[kind]!,
        pending: pending(kind),
        today: today.get(kind) ?? 0,
        total: total(kind),
        paced: PACED_KINDS.includes(kind),
        limit: limits.get(kind) ?? null,
    }))
}
