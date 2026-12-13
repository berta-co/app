// How many emails go out per day (UTC), set on /admin/emails. Only the emails that can wait are held back (the jobs that
// ask `emailBudget`); account and event emails always go, and count towards the total.
import { sql } from "kysely"
import { db } from "../db"
import { EmailKind } from "./funnel"

/** The `kind` of the limit on all emails together. */
export const ALL_EMAILS = 0

/** The kinds that wait for room: the ones with a limit of their own. */
export const PACED_KINDS: number[] = [
    EmailKind.Invite, EmailKind.Questionnaire, EmailKind.Pair, EmailKind.Test, EmailKind.Contacts, EmailKind.Schedule,
    EmailKind.App, EmailKind.Referral, EmailKind.Survey, EmailKind.PhoneReady,
]

/** What holds until a limit is saved. The phone email goes to a backlog, so it waits to be told how many. */
const DEFAULTS: Record<number, number> = { [EmailKind.PhoneReady]: 0 }

/** The limit of each kind that has one; a kind that is missing has none. */
export async function emailLimits(): Promise<Map<number, number>> {
    const limits = new Map<number, number | null>(Object.entries(DEFAULTS).map(([kind, n]) => [Number(kind), n]))
    for (const row of await db.selectFrom("email_limits").selectAll().execute()) limits.set(row.kind, row.per_day)
    return new Map([...limits].filter((e): e is [number, number] => e[1] !== null))
}

export async function setEmailLimits(limits: { kind: number; per_day: number | null }[]): Promise<void> {
    if (limits.length === 0) return
    await db.insertInto("email_limits").values(limits).onConflict((oc) => oc.column("kind").doUpdateSet({ per_day: sql<number | null>`excluded.per_day` })).execute()
}

/** Emails of each kind sent since midnight UTC (`email_sends`). */
export async function sentToday(now = new Date()): Promise<Map<number, number>> {
    const midnight = new Date(`${now.toISOString().slice(0, 10)}T00:00:00Z`)
    const rows = await db.selectFrom("email_sends").select(["kind", sql<string>`count(*)`.as("n")]).where("sent_at", ">=", midnight).groupBy("kind").execute()
    return new Map(rows.map((r) => [r.kind, Number(r.n)]))
}

/**
 * For one run of a job: `take(kind)` says whether one more email of this kind fits today, and counts it. Read once, so two
 * runs at the very same time could together go over a limit (they still send nobody the same email twice).
 */
export async function emailBudget(now = new Date()): Promise<(kind: number) => boolean> {
    const [limits, sent] = await Promise.all([emailLimits(), sentToday(now)])
    let total = [...sent.values()].reduce((a, b) => a + b, 0)
    return (kind) => {
        const n = sent.get(kind) ?? 0
        if (n >= (limits.get(kind) ?? Infinity) || total >= (limits.get(ALL_EMAILS) ?? Infinity)) return false
        sent.set(kind, n + 1)
        total++
        return true
    }
}
