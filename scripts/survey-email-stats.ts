// Usage: bun scripts/survey-email-stats.ts <survey_id>  — what became of a survey's invitation emails, from Resend (delivered, opened,
// clicked, bounced...), next to how many answered. Opens and clicks need tracking on the sending domain (Resend dashboard, Domains).
// Asks Resend once per email, slowly (its rate limit), so it takes a while for many.
import { db } from "../db"

const id = Number(process.argv[2])
if (!Number.isInteger(id)) throw new Error("usage: bun scripts/survey-email-stats.ts <survey_id>")
const key = process.env.RESEND_API_KEY
if (!key) throw new Error("RESEND_API_KEY is not set")
const invites = await db.selectFrom("survey_invites").select(["user_id", "email_id"]).where("survey_id", "=", id).where("sent_at", "is not", null).where("email_id", "is not", null).execute()
const answered = new Set((await db.selectFrom("survey_responses").select("user_id").where("survey_id", "=", id).execute()).map((r) => r.user_id))
const events = new Map<string, number>()
for (const invite of invites) {
    const res = await fetch(`https://api.resend.com/emails/${invite.email_id}`, { headers: { Authorization: `Bearer ${key}` } })
    const last = res.ok ? ((await res.json()) as { last_event?: string }).last_event ?? "unknown" : `error ${res.status}`
    events.set(last, (events.get(last) ?? 0) + 1)
    await Bun.sleep(600)
}
console.log(`survey ${id}: ${invites.length} invitations sent, ${invites.filter((i) => answered.has(i.user_id)).length} answered`)
console.log("last event of each email (opened and clicked count the best one):")
for (const [event, n] of [...events].sort((a, b) => b[1] - a[1])) console.log(`  ${event}: ${n}`)
process.exit(0)
