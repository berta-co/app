// Waitlist invitations: `bun job/invite.ts`, daily (app.yml). While spots are free, waiting users are emailed a button
// that activates them (src/activate-page.tsx), earliest signup first, at most one email per free spot and one per user.
// Whoever confirms first gets the spot; who comes too late is invited again by a later run (src/waitlist.ts).
import { sql } from "kysely"
import { db } from "../db"
import { bounceHold } from "../src/bounces"
import { notifyDiscord, reportError } from "../src/discord"
import { sendEmail, type EmailInput } from "../src/email"
import { emailBudget } from "../src/email-limits"
import { inviteEmail } from "../src/email-templates"
import { EmailKind, logEmail, tagEmail } from "../src/funnel"
import { inviteUrl } from "../src/invite-token"
import { runJob } from "../src/job"
import { INVITE_CLAIM_MS, INVITE_EMAIL_PAUSE_MS } from "../src/limits"
import { freeSpotCount } from "../src/waitlist"

const LOCK_KEY = 7002

type Options = { send?: (e: EmailInput) => Promise<unknown>; pauseMs?: number; bounced?: () => Promise<Set<string>> }
type Result = { invited: number[]; failed: number[] }

/** Waiting, and not invited yet (or claimed by a run that never finished). */
const eligible = (now: Date) => sql<boolean>`activated_at is null and (invited_at is null or (not invite_sent and invited_at < ${new Date(now.getTime() - INVITE_CLAIM_MS)}))`

async function sendInvitations(now: Date, send: (e: EmailInput) => Promise<unknown>, pauseMs: number, bounced?: Options["bounced"]): Promise<Result> {
    const result: Result = { invited: [], failed: [] }
    const spots = await freeSpotCount()
    if (spots <= 0) return result
    const held = await bounceHold(now, bounced)
    // Held addresses don't take a spot: the next in line does.
    const waiting = await db.selectFrom("users").select(["user_id", "email"]).where(eligible(now)).orderBy("created_at").orderBy("user_id").execute()
    const next = waiting.filter((u) => !held(u.email)).slice(0, spots)
    const take = await emailBudget(now)
    for (const [i, { user_id }] of next.entries()) {
        if (!take(EmailKind.Invite)) break
        if (i > 0) await Bun.sleep(pauseMs)
        // Claimed before sending, so a click that misses (which clears it) cannot be overwritten afterwards.
        const user = await db.updateTable("users").set({ invited_at: now, invite_sent: false }).where("user_id", "=", user_id).where(eligible(now)).returning(["email", "lang"]).executeTakeFirst()
        if (!user) continue
        const claimed = () => db.updateTable("users").where("user_id", "=", user_id).where("invited_at", "=", now)
        try {
            const tagged = tagEmail({ to: user.email, ...inviteEmail(user.lang, inviteUrl(user_id)) })
            await send(tagged.email)
            await logEmail(user_id, EmailKind.Invite, tagged.token, now)
            await claimed().set({ invite_sent: true }).execute()
            result.invited.push(user_id)
        } catch (e) {
            console.error(`invite: email to user #${user_id} failed:`, e instanceof Error ? e.message : e)
            reportError("invitation email", e)
            await claimed().set({ invited_at: null }).execute()
            result.failed.push(user_id)
        }
    }
    if (result.invited.length) notifyDiscord("signup", `invited ${result.invited.length} waitlisted user(s)`)
    return result
}

export async function invite(now = new Date(), opts: Options = {}): Promise<Result> {
    // Tests inject `send`; otherwise nothing is claimed or sent under `bun test`.
    const send = opts.send ?? (process.env.NODE_ENV === "test" ? null : sendEmail)
    if (!send) return { invited: [], failed: [] }
    // One run at a time: two would each invite as many as there are spots.
    return db.connection().execute(async (conn) => {
        const { rows } = await sql<{ ok: boolean }>`select pg_try_advisory_lock(${LOCK_KEY}) as ok`.execute(conn)
        if (!rows[0]?.ok) return { invited: [], failed: [] }
        try {
            return await sendInvitations(now, send, opts.pauseMs ?? INVITE_EMAIL_PAUSE_MS, opts.bounced)
        } finally {
            await sql`select pg_advisory_unlock(${LOCK_KEY})`.execute(conn)
        }
    })
}

if (import.meta.main) await runJob("invite", () => invite())
