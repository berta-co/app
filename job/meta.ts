// The funnel reported to Meta (docs/facebook-ads.md): for each account kept at signup (meta_users), the first device it
// paired, contact, own template and schedule, each once, dated when it happened. Read from the data itself, so every way of
// making them counts (dashboard, API, MCP, import, the worker's pairing). DigitalOcean runs this every 15 minutes
// (app.yml); `bun job/meta.ts` runs it at once.
import { sql, type RawBuilder } from "kysely"
import { db } from "../db"
import { reportError } from "../src/discord"
import { runJob } from "../src/job"
import { META_FUNNEL_MAX_AGE_MS, META_FUNNEL_RETRY_MS, META_FUNNEL_TRIES } from "../src/limits"
import { metaLive, sendFunnelEvent, type FunnelEvent } from "../src/meta"

/** App-level enum stored in `meta_events.type` (smallint). Never renumber; only append. */
export const MetaStep = { DevicePaired: 1, ContactCreated: 2, TemplateCreated: 3, ScheduleCreated: 4, OnboardingQuestionnaire: 5, OnboardingTest: 6, OnboardingDone: 7, OnboardingQuestion1: 8, OnboardingQuestion2: 9, OnboardingQuestion3: 10, OnboardingGreetingOccasion: 11, OnboardingGreetingTemplate: 12, OnboardingGreetingContact: 13, OnboardingGreetingScheduled: 14, OnboardingGreetingGroup: 15, OnboardingGreetingGoogle: 16, OnboardingGreetingGroups: 17 } as const

/** When the account `m` first did each step, or null. */
const FIRST: Record<FunnelEvent, RawBuilder<unknown>> = {
    DevicePaired: sql`(select min(d.paired_at) from devices d where d.user_id = m.user_id)`,
    ContactCreated: sql`(select min(c.created_at) from contacts c where c.user_id = m.user_id)`,
    TemplateCreated: sql`(select min(t.created_at) from templates t where t.user_id = m.user_id)`,
    ScheduleCreated: sql`least((select min(s.created_at) from schedules s where s.user_id = m.user_id), (select min(g.created_at) from group_schedules g where g.user_id = m.user_id))`,
    // onboarding_steps.step: Questionnaire 1, QuestionnaireSkipped 2, TestSent 3, TestSkipped 4, Done 5, FirstQuestion 7, SecondQuestion 8, ThirdQuestion 9,
    // GreetingOccasion 12, GreetingTemplate 13, GreetingContact 14, GreetingScheduled 15, GreetingGroup 16, GreetingGoogle 17, GreetingGroups 18.
    // A skip counts as the step. `OnboardingQuestionnaire` is the last (third) question, the same moment as `OnboardingQuestion3`.
    OnboardingQuestion1: sql`(select min(o.at) from onboarding_steps o where o.user_id = m.user_id and o.step in (7, 1, 2))`,
    OnboardingQuestion2: sql`(select min(o.at) from onboarding_steps o where o.user_id = m.user_id and o.step in (8, 1, 2))`,
    OnboardingQuestion3: sql`(select min(o.at) from onboarding_steps o where o.user_id = m.user_id and o.step in (9, 1, 2))`,
    OnboardingQuestionnaire: sql`(select min(o.at) from onboarding_steps o where o.user_id = m.user_id and o.step in (1, 2))`,
    OnboardingGreetingOccasion: sql`(select min(o.at) from onboarding_steps o where o.user_id = m.user_id and o.step = 12)`,
    OnboardingGreetingTemplate: sql`(select min(o.at) from onboarding_steps o where o.user_id = m.user_id and o.step = 13)`,
    OnboardingGreetingContact: sql`(select min(o.at) from onboarding_steps o where o.user_id = m.user_id and o.step = 14)`,
    OnboardingGreetingScheduled: sql`(select min(o.at) from onboarding_steps o where o.user_id = m.user_id and o.step = 15)`,
    OnboardingGreetingGroup: sql`(select min(o.at) from onboarding_steps o where o.user_id = m.user_id and o.step = 16)`,
    OnboardingGreetingGoogle: sql`(select min(o.at) from onboarding_steps o where o.user_id = m.user_id and o.step = 17)`,
    OnboardingGreetingGroups: sql`(select min(o.at) from onboarding_steps o where o.user_id = m.user_id and o.step = 18)`,
    OnboardingTest: sql`(select min(o.at) from onboarding_steps o where o.user_id = m.user_id and o.step in (3, 4))`,
    OnboardingDone: sql`(select min(o.at) from onboarding_steps o where o.user_id = m.user_id and o.step = 5)`,
}

type Due = { user_id: number; email: string; fbc: string | null; user_agent: string; at: Date | string }

/** The accounts whose step happened, is young enough for Meta, and was neither sent, given up on nor tried just now. */
async function due(step: FunnelEvent, now: Date): Promise<Due[]> {
    const earliest = new Date(now.getTime() - META_FUNNEL_MAX_AGE_MS)
    const retryable = new Date(now.getTime() - META_FUNNEL_RETRY_MS)
    const { rows } = await sql<Due>`
        select m.user_id, u.email, m.fbc, m.user_agent, ${FIRST[step]} as at from meta_users m join users u on u.user_id = m.user_id
        where ${FIRST[step]} > ${earliest}
          and not exists (select 1 from meta_events e where e.user_id = m.user_id and e.type = ${MetaStep[step]}
                          and (e.sent_at is not null or e.tries >= ${META_FUNNEL_TRIES} or e.claimed_at > ${retryable}))
        order by m.user_id
    `.execute(db)
    return rows
}

/** Takes the right to send this event now: false when another run holds it, or the last try was too recent. */
async function claim(user_id: number, type: number, now: Date): Promise<boolean> {
    const retryable = new Date(now.getTime() - META_FUNNEL_RETRY_MS)
    const row = await db
        .insertInto("meta_events")
        .values({ user_id, type, claimed_at: now })
        .onConflict((oc) =>
            oc
                .columns(["user_id", "type"])
                .doUpdateSet({ tries: sql<number>`meta_events.tries + 1`, claimed_at: now })
                .where("meta_events.sent_at", "is", null)
                .where("meta_events.tries", "<", META_FUNNEL_TRIES)
                .where("meta_events.claimed_at", "<=", retryable),
        )
        .returning("user_id")
        .executeTakeFirst()
    return !!row
}

export async function sendMetaFunnel(now = new Date()): Promise<{ sent: number; failed: number }> {
    const result = { sent: 0, failed: 0 }
    // Off outside production: nothing is claimed either.
    if (!metaLive()) return result
    for (const step of Object.keys(MetaStep) as FunnelEvent[]) {
        for (const account of await due(step, now)) {
            const type = MetaStep[step]
            try {
                if (!(await claim(account.user_id, type, now))) continue
                await sendFunnelEvent(step, account, new Date(account.at))
                await db.updateTable("meta_events").set({ sent_at: now }).where("user_id", "=", account.user_id).where("type", "=", type).execute()
                result.sent++
            } catch (e) {
                console.error(`meta: ${step} of user #${account.user_id} failed:`, e instanceof Error ? e.message : e)
                reportError("meta funnel", e)
                result.failed++
            }
        }
    }
    return result
}

if (import.meta.main) await runJob("meta", () => sendMetaFunnel())
