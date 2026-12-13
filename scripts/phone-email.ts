// Usage: bun scripts/phone-email.ts [--send] [--limit N]
// The one-off email to accounts that never paired while that needed a computer: "you can now set up from your phone".
// Without --send it only counts and prints the English text. Each account gets it once (`emails`, like the reminders), so
// it can be run again, e.g. with --limit on consecutive days to stay within the email provider's daily allowance.
// It reads .env, so it writes to the live database and sends real email.
import { sql } from "kysely"
import { db } from "../db"
import { claim, ReminderEmail } from "../job/reminders"
import { sendEmails, type EmailInput, type SendResult } from "../src/email"
import { reminderEmail } from "../src/email-templates"
import { EmailKind, logEmail, tagEmail } from "../src/funnel"
import type { Lang } from "../src/i18n"
import { unsubscribeUrl } from "../src/unsubscribe"

/** Accounts made from then on never saw the read-only phone dashboard. */
const BEFORE = new Date("2026-12-14T00:00:00Z")

type Due = { user_id: number; email: string; lang: Lang }

export async function phoneEmailDue(before = BEFORE): Promise<Due[]> {
    const { rows } = await sql<Due>`
        select u.user_id, u.email, u.lang from users u
        where u.activated_at is not null and u.email_opt_out_at is null and u.created_at < ${before}
          and not exists (select 1 from devices d where d.user_id = u.user_id and (d.paired or d.paired_at is not null))
          and not exists (select 1 from emails e where e.user_id = u.user_id and e.type = ${ReminderEmail.PhoneReady} and e.sent_at is not null)
        order by u.user_id
    `.execute(db)
    return rows
}

type Options = { limit?: number; sendMany?: (emails: EmailInput[]) => Promise<SendResult[]> }

export async function sendPhoneEmails(before = BEFORE, { limit = Infinity, sendMany = sendEmails }: Options = {}): Promise<{ sent: number; failed: number }> {
    const now = new Date()
    const claimed: { user_id: number; token: string; email: EmailInput }[] = []
    for (const user of await phoneEmailDue(before)) {
        if (claimed.length >= limit) break
        if (!(await claim(user.user_id, ReminderEmail.PhoneReady, now))) continue
        const url = unsubscribeUrl(user.user_id)
        const { email, token } = tagEmail({ to: user.email, ...reminderEmail(user.lang, "phone", url), headers: { "List-Unsubscribe": `<${url}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" } })
        claimed.push({ user_id: user.user_id, token, email })
    }
    const result = { sent: 0, failed: 0 }
    const results = claimed.length ? await sendMany(claimed.map((c) => c.email)) : []
    for (const [i, c] of claimed.entries()) {
        const r = results[i]
        if (r && "id" in r) {
            await db.updateTable("emails").set({ sent_at: now }).where("user_id", "=", c.user_id).where("type", "=", ReminderEmail.PhoneReady).execute()
            await logEmail(c.user_id, EmailKind.PhoneReady, c.token, now)
            result.sent++
        } else {
            console.error(`phone email to user #${c.user_id} failed:`, r && "error" in r ? r.error : "no result")
            result.failed++
        }
    }
    return result
}

if (import.meta.main) {
    const at = process.argv.indexOf("--limit")
    const limit = at < 0 ? Infinity : Number(process.argv[at + 1])
    if (!(limit > 0)) throw new Error("usage: bun scripts/phone-email.ts [--send] [--limit N]")
    const due = await phoneEmailDue()
    const byLang: Record<string, number> = {}
    for (const u of due) byLang[u.lang] = (byLang[u.lang] ?? 0) + 1
    console.log(`${due.length} accounts due`, byLang)
    const sample = reminderEmail("en", "phone", "<unsubscribe link>")
    console.log(`\nSubject: ${sample.subject}\n\n${sample.text}`)
    if (!process.argv.includes("--send")) console.log("Nothing sent. Add --send to send.")
    else {
        // The opt-out link is signed with this machine's secret: production must accept it.
        const check = due[0] && (await fetch(unsubscribeUrl(due[0].user_id)))
        if (check && !check.ok) throw new Error(`berta.co refuses the unsubscribe link (${check.status}): is COOKIE_SECRET the production one? Nothing sent.`)
        console.log(await sendPhoneEmails(BEFORE, { limit }))
    }
    process.exit(0)
}
