// The onboarding's greeting step (src/onboarding.ts): a user who wants birthday or holiday greetings leaves the onboarding with
// one scheduled. The occasion and design are saved as they are picked (the Google import leaves the page in between); the
// template and the schedule are made only at the end, by the same functions as everywhere else.
import { sql } from "kysely"
import { db } from "../db"
import { addGroupSchedule, addSchedules, getTimezone, listContacts, listGroups, NotFoundError, templateBody, ValidationError } from "./api"
import { GREETING_DESIGNS, GREETING_OCCASIONS, GREETING_WANTS, greetingImage, greetingWhen, localTime, suggestOccasion, type GreetingDesign, type GreetingOccasion } from "./greeting-options"
import type { Lang } from "./i18n"
import { langs } from "./i18n/langs"
import { hasFooter } from "./footer"
import { BASE, BATCH_MAX, SCHEDULE_TITLE_MAX } from "./limits"
import { OnboardingStep, recordStep } from "./onboarding"
import { notifyUser } from "./push"
import { getBalance, getUsage, withRoom } from "./quota"

const answered = async (userId: number, question: string): Promise<string[]> =>
    (await db.selectFrom("onboarding_answers").select("answer").where("user_id", "=", userId).where("question", "=", question).executeTakeFirst())?.answer.options ?? []

/** Whether this user's onboarding has the greeting step: they asked for greetings, have none scheduled and have room for its template. */
export async function needsGreeting(userId: number): Promise<boolean> {
    if (!(await answered(userId, "want")).some((w) => GREETING_WANTS.includes(w))) return false
    const { rows } = await sql<{ busy: boolean }>`
        select exists (select 1 from schedules where user_id = ${userId}) or exists (select 1 from group_schedules where user_id = ${userId})
            or (select count(*) from templates where user_id = ${userId}) >= ${BASE.templates} as busy`.execute(db)
    return !rows[0]!.busy
}

export async function greetingChoices(userId: number): Promise<{ occasion: GreetingOccasion | null; design: GreetingDesign | null }> {
    const [o] = await answered(userId, "greeting_occasion")
    const [d] = await answered(userId, "greeting_design")
    const occasion = GREETING_OCCASIONS.find((x) => x === o) ?? null
    return { occasion, design: (occasion && GREETING_DESIGNS[occasion].find((x) => x === d)) || null }
}

export async function suggestedOccasion(userId: number): Promise<GreetingOccasion> {
    const { timezone } = await getTimezone(userId)
    return suggestOccasion(await answered(userId, "want"), localTime(timezone))
}

/** The paired device the greeting goes out from: the step is only shown with one. */
export const greetingDevice = (userId: number) => db.selectFrom("devices").select("device_id").where("user_id", "=", userId).where("paired", "=", true).orderBy("device_id").executeTakeFirstOrThrow()

/** The contacts added since the user first left for the Google import from this step: they all get the greeting. */
async function importedContacts(userId: number): Promise<number[]> {
    const rows = await db
        .selectFrom("contacts")
        .innerJoin("onboarding_answers as a", "a.user_id", "contacts.user_id")
        .select("contacts.contact_id")
        .where("contacts.user_id", "=", userId)
        .where("a.question", "=", "greeting_google")
        .whereRef("contacts.created_at", ">=", "a.at")
        .orderBy("contacts.contact_id")
        .limit(BATCH_MAX)
        .execute()
    return rows.map((r) => r.contact_id)
}

/** Marks when the user first left for the Google import. */
export const leaveForGoogle = (userId: number) =>
    db.insertInto("onboarding_answers").values({ user_id: userId, question: "greeting_google", survey_id: 0, answer: { options: [] } }).onConflict((oc) => oc.doNothing()).execute()

/** What the step shows: the choices so far, the suggestion and the groups and contacts to pick from. */
export async function getGreeting(userId: number) {
    const [choices, suggested, contacts, groups, device, footer] = await Promise.all([greetingChoices(userId), suggestedOccasion(userId), listContacts(userId), listGroups(userId), greetingDevice(userId), hasFooter(userId)])
    return {
        /** Whether the message goes out with "berta.co" at its end. */
        footer,
        ...choices,
        suggested,
        contacts: contacts.map((c) => ({ contact_id: c.contact_id, name: c.name, first_name: c.first_name, phone: c.phone })),
        imported: await importedContacts(userId),
        credits: await getBalance(userId),
        /** How many more groups the account has room for. */
        groupRoom: Math.max(0, (await getUsage(userId)).groups.limit - groups.length),
        groups: groups.filter((g) => g.device_id === device.device_id).map((g) => ({ group_id: g.group_id, name: g.name })),
    }
}

const save = (userId: number, question: string, value: string) =>
    db
        .insertInto("onboarding_answers")
        .values({ user_id: userId, question, survey_id: 0, answer: { options: [value] } })
        .onConflict((oc) => oc.columns(["user_id", "question"]).doUpdateSet({ answer: { options: [value] }, at: new Date() }))
        .execute()

/** False when there is no such occasion. */
export async function chooseOccasion(userId: number, occasion: unknown): Promise<GreetingOccasion | null> {
    const found = GREETING_OCCASIONS.find((x) => x === occasion)
    if (!found) return null
    await save(userId, "greeting_occasion", found)
    await recordStep(userId, OnboardingStep.GreetingOccasion)
    return found
}

/** Null when the design is not one of the chosen occasion's. */
export async function chooseDesign(userId: number, design: unknown): Promise<GreetingDesign | null> {
    const { occasion } = await greetingChoices(userId)
    const found = occasion && GREETING_DESIGNS[occasion].find((x) => x === design)
    if (!found) return null
    await save(userId, "greeting_design", found)
    await recordStep(userId, OnboardingStep.GreetingTemplate)
    return found
}

/** The user's template of this design, made with its picture if they have none with its text. A group's has no name to fill in. */
async function designTemplate(userId: number, design: GreetingDesign, lang: Lang, group: boolean, edited?: string): Promise<{ template_id: number; created: boolean }> {
    const text = langs[lang].dash.onboarding.greeting.templates[design]!
    const name = text.name
    const body = edited ?? (group ? text.groupBody : text.body)
    const existing = await db.selectFrom("templates").select("template_id").where("user_id", "=", userId).where("body", "=", body).executeTakeFirst()
    if (existing) return { template_id: existing.template_id, created: false }
    const { template_id } = await withRoom(userId, "templates", 1, async (trx) => {
        const t = await trx.insertInto("templates").values({ user_id: userId, name, body, lang }).returning("template_id").executeTakeFirstOrThrow()
        await trx.insertInto("media").values({ ...greetingImage(design), user_id: userId, template_id: t.template_id }).execute()
        return t
    })
    void notifyUser(userId, ["templates"])
    return { template_id, created: true }
}

export type Scheduled =
    | { result: "not_chosen" | "invalid" | "already" }
    | { result: "scheduled"; dtstart: string; occasion: GreetingOccasion; design: GreetingDesign; count: number; recipient: "group" | "person"; newRecipient: boolean }

/** Makes the chosen template and its yearly schedule for each of `group_ids` or `contact_ids` (a birthday: one), once. Throws what `addSchedules` and `addGroupSchedule` throw. */
export async function scheduleGreeting(userId: number, input: { group_ids?: unknown; contact_ids?: unknown; time?: unknown; month?: unknown; day?: unknown; body?: unknown }, lang: Lang): Promise<Scheduled> {
    const { occasion, design } = await greetingChoices(userId)
    if (!occasion || !design) return { result: "not_chosen" }
    // The user's own wording, if they changed it; the picture stays the design's.
    const edited = input.body === undefined ? undefined : templateBody.safeParse(input.body)
    if (edited && !edited.success) return { result: "invalid" }
    const { timezone } = await getTimezone(userId)
    const when = greetingWhen(occasion, { time: String(input.time), month: Number(input.month) || undefined, day: Number(input.day) || undefined }, localTime(timezone))
    const group = input.group_ids !== undefined
    const given = group ? input.group_ids : input.contact_ids
    const ids = [...new Set((Array.isArray(given) ? given : []).map(Number))]
    // Groups or people, never both. A birthday greeting to a person is one person's.
    const many = ids.length > (!group && occasion === "birthday" ? 1 : BATCH_MAX)
    if (!when || (group && input.contact_ids !== undefined) || !ids.length || many || !ids.every((id) => Number.isSafeInteger(id) && id > 0)) return { result: "invalid" }
    const to: { id: number; name: string }[] = group
        ? await db.selectFrom("groups").select(["group_id as id", "name"]).where("user_id", "=", userId).where("group_id", "in", ids).execute()
        : await db.selectFrom("contacts").select(["contact_id as id", "name"]).where("user_id", "=", userId).where("contact_id", "in", ids).orderBy("contact_id").execute()
    if (to.length !== ids.length) throw new NotFoundError()
    const device = await greetingDevice(userId)
    // Claimed first: of two submits at once, one schedules.
    if (!(await recordStep(userId, OnboardingStep.GreetingScheduled))) return { result: "already" }
    let template: { template_id: number; created: boolean } | undefined
    let count = to.length
    try {
        template = await designTemplate(userId, design, lang, group, edited?.data)
        const template_id = template.template_id
        const title = (name: string) => `${langs[lang].dash.onboarding.greeting.templates[design]!.name}: ${name}`.slice(0, SCHEDULE_TITLE_MAX)
        // A failure drops a template made just now, and its schedules with it.
        if (group) for (const g of to) await addGroupSchedule(userId, { title: title(g.name), group_id: g.id, template_id, ...when })
        else {
            const made = await addSchedules(userId, { schedules: to.map((c) => ({ title: title(c.name), device_id: device.device_id, contact_id: c.id, template_id, ...when })) })
            // All refused (opted out, say): nothing was scheduled. Some refused: the rest go out.
            count = to.length - made.invalid.length
            if (!count) throw new ValidationError(made.invalid[0]!.error)
        }
    } catch (err) {
        await db.deleteFrom("onboarding_steps").where("user_id", "=", userId).where("step", "=", OnboardingStep.GreetingScheduled).execute()
        if (template?.created) await db.deleteFrom("templates").where("user_id", "=", userId).where("template_id", "=", template.template_id).execute()
        throw err
    }
    const newRecipient = await recordStep(userId, OnboardingStep.GreetingContact)
    // Groups are what we want to learn to win: a step of their own.
    if (group) await recordStep(userId, OnboardingStep.GreetingGroup)
    return { result: "scheduled", dtstart: when.dtstart, occasion, design, count, recipient: group ? "group" : "person", newRecipient }
}
