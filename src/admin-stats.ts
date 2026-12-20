// The numbers of the admin panel (src/admin.tsx): every account together. "Recent" is the last ANALYTICS_DAYS days.
import { sql } from "kysely"
import { db } from "../db"
import { EmailKind, utcDay } from "./funnel"
import { ANALYTICS_DAYS } from "./limits"

const sinceOf = (now: Date) => new Date(now.getTime() - ANALYTICS_DAYS * 86_400_000)

/** The admin's own account (ADMIN_EMAIL) is left out of every number: its tests and purchases are not use of the product. */
const notAdmin = () => sql<boolean>`u.email is distinct from ${process.env.ADMIN_EMAIL?.trim().toLowerCase() ?? ""}`

export async function getSystemStats(now = new Date()) {
    const since = sinceOf(now)
    const { rows } = await sql<Record<string, string>>`select
        (select count(*) from users u where ${notAdmin()}) as users,
        (select count(*) from devices d join users u on u.user_id = d.user_id where d.paired and ${notAdmin()}) as paired_devices,
        -- Their own templates: the welcome one, made at signup, has no created_at.
        (select count(distinct t.user_id) from templates t join users u on u.user_id = t.user_id where t.created_at is not null and ${notAdmin()}) as with_template,
        -- Results, which outlive their schedules and contacts. A missed message is a failed one.
        (select count(*) from sent s join users u on u.user_id = s.user_id where s.status = 'sent' and s.created_at >= ${since} and ${notAdmin()}) as sent,
        (select count(*) from sent s join users u on u.user_id = s.user_id where s.status in ('failed', 'missed') and s.created_at >= ${since} and ${notAdmin()}) as failed
    `.execute(db)
    const n = (key: string) => Number(rows[0]![key])
    return { users: n("users"), paired_devices: n("paired_devices"), with_template: n("with_template"), sent: n("sent"), failed: n("failed") }
}

/** The emails of the funnel, by the step their reader is at: signed up, paired, created a template, created a schedule, sent a message. */
const EMAIL_STEPS: number[][] = [
    [EmailKind.Welcome, EmailKind.Invite, EmailKind.Questionnaire, EmailKind.Pair, EmailKind.PhoneReady],
    [EmailKind.Test, EmailKind.Contacts, EmailKind.Schedule, EmailKind.LoggedOut],
    [EmailKind.App],
    [EmailKind.Referral, EmailKind.Survey, EmailKind.Runway, EmailKind.OutOfCredits],
]

export type FunnelRow = {
    /** Source in src/funnel.ts; null = accounts whose source is not known. */
    source: number | null
    /** Visited, clicked sign in, signed up, paired, created a template, created a schedule, sent a message, bought. */
    steps: number[]
    /** [sent, clicked] for each of EMAIL_STEPS. */
    mail: [number, number][]
}

/**
 * The funnel of the last ANALYTICS_DAYS days, per source: visitors (counted once a day), then the accounts created in that
 * time (once visits are counted, only those from then on, so the steps compare) and how far they got (a later step counts for the earlier ones, since what was deleted leaves no row), and the
 * emails sent in that time to accounts of that source.
 */
export async function getFunnel(now = new Date()): Promise<{ visitsSince: string | null; rows: FunnelRow[] }> {
    const since = sinceOf(now)
    const day = utcDay(ANALYTICS_DAYS, now)
    const visits = sql<{ source: number; visited: string; signin: string }>`
        select source, count(*) as visited, count(*) filter (where signin) as signin from visits where day > ${day} group by source`
    const first = await sql<{ since: string | null }>`select to_char(min(day), 'YYYY-MM-DD') as since from visits`.execute(db)
    const visitsSince = first.rows[0]!.since
    // On the first day of counting, only an account with a source is known to have come after it began.
    const counted = visitsSince ? sql<boolean>`(u.source is not null or u.created_at >= ${new Date(Date.parse(visitsSince) + 86_400_000)})` : sql<boolean>`true`
    const accounts = sql<{ source: number | null; signed_up: string; paired: string; templated: string; scheduled: string; sent: string; bought: string }>`
        select source, count(*) as signed_up,
            count(*) filter (where paired or scheduled or sent) as paired,
            count(*) filter (where templated or scheduled or sent) as templated,
            count(*) filter (where scheduled or sent) as scheduled,
            count(*) filter (where sent) as sent,
            count(*) filter (where bought) as bought
        from (select u.source,
            exists (select 1 from devices d where d.user_id = u.user_id and d.paired_at is not null) as paired,
            exists (select 1 from templates t where t.user_id = u.user_id and t.created_at is not null) as templated,
            exists (select 1 from schedules s where s.user_id = u.user_id) or exists (select 1 from group_schedules g where g.user_id = u.user_id) as scheduled,
            exists (select 1 from sent s where s.user_id = u.user_id and s.status = 'sent') as sent,
            exists (select 1 from payments p where p.user_id = u.user_id and not exists (select 1 from refunds r where r.payment_id = p.payment_id)) as bought
            from users u where u.created_at >= ${since} and ${counted} and ${notAdmin()}) a
        group by source`
    const emails = sql<{ source: number | null; kind: number; sent: string; clicked: string }>`
        select u.source, e.kind, count(*) as sent, count(e.clicked_at) as clicked
        from email_sends e join users u on u.user_id = e.user_id where e.sent_at >= ${since} and ${notAdmin()} group by u.source, e.kind`
    const [v, a, e] = await Promise.all([visits.execute(db), accounts.execute(db), emails.execute(db)])

    const rows = new Map<number | null, FunnelRow>()
    const rowOf = (source: number | null) => {
        let row = rows.get(source)
        if (!row) rows.set(source, (row = { source, steps: [0, 0, 0, 0, 0, 0, 0, 0], mail: EMAIL_STEPS.map(() => [0, 0]) }))
        return row
    }
    for (const r of v.rows) rowOf(r.source).steps.splice(0, 2, Number(r.visited), Number(r.signin))
    for (const r of a.rows) rowOf(r.source).steps.splice(2, 6, ...[r.signed_up, r.paired, r.templated, r.scheduled, r.sent, r.bought].map(Number))
    for (const r of e.rows) {
        const step = EMAIL_STEPS.findIndex((kinds) => kinds.includes(r.kind))
        if (step < 0) continue
        const mail = rowOf(r.source).mail[step]!
        mail[0] += Number(r.sent)
        mail[1] += Number(r.clicked)
    }
    return { visitsSince, rows: [...rows.values()] }
}
