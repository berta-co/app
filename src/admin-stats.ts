// The system-wide numbers of the admin panel (src/admin.tsx): every account together. "Recent" is the last ANALYTICS_DAYS days.
// Which WhatsApp sessions are connected is not here: only the worker's memory knows.
import { sql } from "kysely"
import { db } from "../db"
import { ADMIN_ERRORS_LISTED, ADMIN_QUEUE_LATE_MS, ANALYTICS_DAYS } from "./limits"
import { hasResult } from "./runs"

export async function getSystemStats(now = new Date()) {
    const since = new Date(now.getTime() - ANALYTICS_DAYS * 86_400_000)
    const late = new Date(now.getTime() - ADMIN_QUEUE_LATE_MS)
    const counts = sql<Record<string, string>>`select
        (select count(*) from users) as users,
        (select count(*) from users where created_at >= ${since}) as new_users,
        (select count(distinct user_id) from devices where paired) as users_with_paired_device,
        (select count(*) from devices) as devices,
        (select count(*) from devices where paired) as paired_devices,
        (select count(*) from contacts) as contacts,
        (select count(*) from templates) as templates,
        (select count(*) from schedules where active and not completed) + (select count(*) from group_schedules where active and not completed) as active_schedules,
        -- Results, which outlive their schedules and contacts. A missed message is a failed one.
        (select count(*) from sent where status = 'sent' and created_at >= ${since}) as sent,
        (select count(*) from sent where status in ('failed', 'missed') and created_at >= ${since}) as failed,
        (select count(*) from run_at where not ${hasResult}) as queued,
        (select count(*) from run_at where at < ${late} and not ${hasResult}) as late,
        (select count(*) from payments p where not exists (select 1 from refunds r where r.payment_id = p.payment_id)) as purchases,
        (select count(*) from payments p where p.created_at >= ${since} and not exists (select 1 from refunds r where r.payment_id = p.payment_id)) as recent_purchases,
        (select count(distinct user_id) from payments p where not exists (select 1 from refunds r where r.payment_id = p.payment_id)) as paying_users,
        (select count(distinct phone) from removals where created_at >= ${since}) as opt_outs
    `
    const errors = sql<{ error: string; count: string }>`
        select error, count(*) as count from sent
        where status = 'failed' and error is not null and created_at >= ${since}
        group by error order by count(*) desc, error limit ${ADMIN_ERRORS_LISTED}`
    const [{ rows }, top] = await Promise.all([counts.execute(db), errors.execute(db)])
    const n = (key: string) => Number(rows[0]![key])
    return {
        users: n("users"),
        new_users: n("new_users"),
        users_with_paired_device: n("users_with_paired_device"),
        devices: n("devices"),
        paired_devices: n("paired_devices"),
        contacts: n("contacts"),
        templates: n("templates"),
        active_schedules: n("active_schedules"),
        sent: n("sent"),
        failed: n("failed"),
        queued: n("queued"),
        late: n("late"),
        purchases: n("purchases"),
        recent_purchases: n("recent_purchases"),
        paying_users: n("paying_users"),
        opt_outs: n("opt_outs"),
        errors: top.rows.map((r) => ({ error: r.error, count: Number(r.count) })),
    }
}
