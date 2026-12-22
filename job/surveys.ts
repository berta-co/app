// Survey invitations: an open survey with an `invite_audience` (db.sql) is emailed, in its own language, to the users of that language who
// fit the audience, `invite_delay_days` after activation, once each, and not if they already answered or got another invitation lately.
// They are promotional, so each carries the opt-out link (src/unsubscribe.ts) and an opted-out user gets none. DigitalOcean runs this hourly
// (app.yml); `bun job/surveys.ts` runs it at once. They go out in Resend batches. Resend's id of each email is kept (`survey_invites.email_id`) to check what became of it.
import { sql, type RawBuilder } from "kysely"
import { db, type SurveyAudience } from "../db"
import { bounceHold } from "../src/bounces"
import { reportError } from "../src/discord"
import { emailBudget } from "../src/email-limits"
import { sendEmails, type EmailInput, type SendResult } from "../src/email"
import { surveyInviteEmail } from "../src/email-templates"
import { EmailKind, logEmail, tagEmail } from "../src/funnel"
import type { Lang } from "../src/i18n"
import { REMINDER_RETRY_MS, REMINDER_TRIES, SURVEY_INVITE_GAP_DAYS, SURVEY_INVITE_WINDOW_DAYS } from "../src/limits"
import { runJob } from "../src/job"
import { unsubscribeUrl } from "../src/unsubscribe"

type Due = { survey_id: number; title: string; credits: number; user_id: number; email: string; lang: Lang }

const DAY_MS = 86_400_000

/** Who an audience is: a condition on the outer `users u`. */
const AUDIENCES: Record<SurveyAudience, RawBuilder<unknown>> = {
    // Never paired a device (a logged-out one has its own email).
    never_paired: sql`not exists (select 1 from devices d where d.user_id = u.user_id and (d.paired or d.paired_at is not null))`,
}

/** Every (survey, user) invitation due now. A user with several is given the oldest survey: the others wait until the gap has passed. */
export async function due(now: Date): Promise<Due[]> {
    const gap = new Date(now.getTime() - SURVEY_INVITE_GAP_DAYS * DAY_MS)
    const rows: Due[] = []
    for (const audience of Object.keys(AUDIENCES) as SurveyAudience[]) {
        const { rows: found } = await sql<Due>`
            select s.survey_id, s.title, s.credits, u.user_id, u.email, u.lang
            from surveys s join users u on u.lang = s.lang
            where s.open and s.invite_audience = ${audience}
              and u.activated_at is not null and u.email_opt_out_at is null
              and u.activated_at <= ${now}::timestamptz - make_interval(days => s.invite_delay_days)
              and u.activated_at > ${now}::timestamptz - make_interval(days => s.invite_delay_days + ${SURVEY_INVITE_WINDOW_DAYS})
              and ${AUDIENCES[audience]}
              and not exists (select 1 from survey_responses r where r.survey_id = s.survey_id and r.user_id = u.user_id)
              and not exists (select 1 from survey_invites i where i.survey_id = s.survey_id and i.user_id = u.user_id and (i.sent_at is not null or i.tries >= ${REMINDER_TRIES}))
              and not exists (select 1 from survey_invites i where i.user_id = u.user_id and i.sent_at > ${gap})
              and (s.max_responses is null or (select count(*) from survey_responses r where r.survey_id = s.survey_id) < s.max_responses)
            order by u.user_id, s.survey_id
        `.execute(db)
        rows.push(...found)
    }
    const seen = new Set<number>()
    return rows.filter((r) => !seen.has(r.user_id) && !!seen.add(r.user_id))
}

/** Takes the right to send this invitation now: false when another run holds it, or the last try was too recent. */
async function claim(survey_id: number, user_id: number, now: Date): Promise<boolean> {
    const retryable = new Date(now.getTime() - REMINDER_RETRY_MS)
    const row = await db
        .insertInto("survey_invites")
        .values({ survey_id, user_id, claimed_at: now })
        .onConflict((oc) =>
            oc
                .columns(["survey_id", "user_id"])
                .doUpdateSet({ tries: sql<number>`survey_invites.tries + 1`, claimed_at: now })
                .where("survey_invites.sent_at", "is", null)
                .where("survey_invites.tries", "<", REMINDER_TRIES)
                .where("survey_invites.claimed_at", "<=", retryable),
        )
        .returning("user_id")
        .executeTakeFirst()
    return !!row
}

type Options = { sendMany?: (emails: EmailInput[]) => Promise<SendResult[]>; pauseMs?: number; bounced?: () => Promise<Set<string>> }

export async function sendSurveyInvites(now = new Date(), opts: Options = {}): Promise<{ sent: number; failed: number }> {
    // Tests inject `sendMany`; otherwise nothing is claimed or sent under `bun test`.
    const sendMany = opts.sendMany ?? (process.env.NODE_ENV === "test" ? null : (emails: EmailInput[]) => sendEmails(emails, opts.pauseMs))
    const result = { sent: 0, failed: 0 }
    if (!sendMany) return result
    // Everything due is claimed first, then sent in Resend batches (src/email.ts) rather than one call per email.
    const claimed: { survey_id: number; user_id: number; token: string; email: EmailInput }[] = []
    const take = await emailBudget(now)
    const held = await bounceHold(now, opts.bounced)
    for (const invite of await due(now)) {
        if (held(invite.email)) continue
        if (!take(EmailKind.Survey)) break
        if (!(await claim(invite.survey_id, invite.user_id, now))) continue
        const url = unsubscribeUrl(invite.user_id)
        const { email, token } = tagEmail({ to: invite.email, ...surveyInviteEmail(invite.lang, invite, url), headers: { "List-Unsubscribe": `<${url}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" } })
        claimed.push({ survey_id: invite.survey_id, user_id: invite.user_id, token, email })
    }
    if (claimed.length === 0) return result
    const results = await sendMany(claimed.map((c) => c.email)).catch((e): SendResult[] => claimed.map(() => ({ error: e instanceof Error ? e.message : String(e) })))
    for (const [i, c] of claimed.entries()) {
        const r = results[i]
        if (r && "id" in r) {
            await db.updateTable("survey_invites").set({ sent_at: now, email_id: r.id }).where("survey_id", "=", c.survey_id).where("user_id", "=", c.user_id).execute()
            await logEmail(c.user_id, EmailKind.Survey, c.token, now)
            result.sent++
        } else {
            const error = r && "error" in r ? r.error : "no result"
            console.error(`surveys: invitation of user #${c.user_id} to survey #${c.survey_id} failed:`, error)
            reportError("survey invitation", new Error(error))
            result.failed++
        }
    }
    return result
}

if (import.meta.main) await runJob("surveys", () => sendSurveyInvites())
