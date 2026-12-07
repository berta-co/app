// What happens to a queued run before it is sent (docs/scheduling.md): whether it is still to be sent, and what it says.
import { sql } from "kysely"
import { db } from "../db"
import { footerApplies, withFooter } from "./footer"
import { RUN_LATE_MS } from "./limits"
import { mediaKey } from "./media"
import { pauseAll } from "./pause"
import { assertCanSend, LimitError } from "./quota"
import { OPTED_OUT_ERROR, optedOut, removalUrl, withRemovalLink } from "./removals"
import { hasResult, recordResult, runDeviceId, runsWithSource } from "./runs"
import { renderTemplate } from "./template"

/** A run that passed shouldSend. `schedule_id` is null for a group's schedule and for a one-time message. */
export type Run = { run_id: number; user_id: number; schedule_id: number | null; device_id: number; at: Date }
/** What to send: `to` is a phone number or a group's WhatsApp id (…@g.us), `text` is the whole message as sent, and the caption of the image `media` (src/media.ts), if any. */
export type Message = { to: string; recipient_name: string; text: string; media?: string }

/**
 * The run, if it is to be sent now; null to drop it. Dropped without a trace: a run that is gone, has a result, is over
 * RUN_LATE_MS late or belongs to a paused schedule. Recorded as failed first: an unpaired device, no credits (which also
 * pauses all the user's schedules) and the daily limit. Throws on a database error: the run then stays pending.
 */
export async function shouldSend(runId: number, now = new Date()): Promise<Run | null> {
    const row = await runsWithSource()
        .innerJoin("devices", (join) => join.on(sql<boolean>`devices.user_id = run_at.user_id and devices.device_id = ${runDeviceId}`))
        .select(["run_at.run_at_id as run_id", "run_at.user_id", "run_at.schedule_id", "devices.device_id", "run_at.at", "devices.paired"])
        .select(sql<boolean | null>`coalesce(schedules.active, group_schedules.active)`.as("active"))
        .select(hasResult.as("has_result"))
        .where("run_at.run_at_id", "=", runId)
        .executeTakeFirst()
    // `active` is null for a one-time run, which pausing does not touch.
    if (!row || row.has_result || row.active === false || now.getTime() - row.at.getTime() > RUN_LATE_MS) return null

    const { paired, active: _, has_result: __, ...run } = row
    if (!paired) {
        await recordResult(run, { status: "failed", error: "device is not paired" })
        return null
    }
    try {
        await assertCanSend(run.user_id)
    } catch (e) {
        if (!(e instanceof LimitError)) throw e
        // Recorded first: the pause drops the pending runs, and this one has its reason to keep.
        await recordResult(run, { status: "failed", error: e.message })
        if (e.resource === "credits") await pauseAll(run.user_id)
        return null
    }
    return run
}

/**
 * The message of a run as it is now (the contact or template may have changed since it was planned); a one-time message is
 * the one it was created with. Null when there is nothing to send: the run is gone, or it is recorded as failed here
 * (a recipient who asked to stop, a blank message). Throws on a database error.
 */
export async function resolve(run: Run): Promise<Message | null> {
    const contactId = sql<number>`coalesce(schedules.contact_id, run_at.contact_id)`
    const templateId = sql<number>`coalesce(schedules.template_id, group_schedules.template_id)`
    // One of the two is there: a run has a contact (its schedule's or its own) or a group.
    const row = await runsWithSource()
        .leftJoin("contacts", (join) => join.on(sql<boolean>`contacts.user_id = run_at.user_id and contacts.contact_id = ${contactId}`))
        .innerJoin("devices", (join) => join.on(sql<boolean>`devices.user_id = run_at.user_id and devices.device_id = ${runDeviceId}`))
        .leftJoin("templates", (join) => join.on(sql<boolean>`templates.user_id = run_at.user_id and templates.template_id = ${templateId}`))
        .leftJoin("media", (join) => join.onRef("media.user_id", "=", "templates.user_id").onRef("media.template_id", "=", "templates.template_id"))
        .select(["run_at.schedule_id", "run_at.group_schedule_id", "run_at.body as literal_body", "run_at.media as literal_media", "contacts.phone", "contacts.name", "contacts.first_name", "contacts.last_name"])
        .select(["groups.wa_id as group_wa_id", "groups.name as group_name"])
        .select(["devices.phone_number", "schedules.removal_link", "templates.body as template_body", "templates.lang as template_lang", "media.hash", "media.type"])
        .select(footerApplies(sql`run_at.user_id`).as("footer"))
        .select(optedOut(sql`run_at.user_id`, sql`devices.phone_number`, sql`contacts.phone`).as("opted_out"))
        .where("run_at.user_id", "=", run.user_id)
        .where("run_at.run_at_id", "=", run.run_id)
        .executeTakeFirst()
    if (!row) return null

    // A group is addressed by its id, and its name fills {{first_name}} and {{full_name}}.
    const to = row.group_wa_id ?? row.phone!
    const person = row.group_name === null ? { first_name: row.first_name!, last_name: row.last_name! } : { first_name: row.group_name, last_name: "" }
    const recipient = { recipient_name: row.group_name ?? row.name!, recipient_phone: to }
    // A scheduled run has its template's text; its own body is only written with the result.
    let text = row.schedule_id === null && row.group_schedule_id === null ? row.literal_body! : renderTemplate(row.template_body!, person)
    // Checked on the message itself, before what is appended: a blank one is not sent as just the footer or the link.
    // E.g. a contact edited to a number that asked to stop (a removal itself drops the pending runs).
    const error = row.opted_out ? OPTED_OUT_ERROR : !text.trim() ? "the message is empty" : null
    if (error) {
        await recordResult(run, { status: "failed", error, ...recipient })
        return null
    }
    // Only contacts' schedules have the link, and they have a template.
    if (row.removal_link) text = withRemovalLink(text, removalUrl({ user_id: run.user_id, sender_phone: row.phone_number, phone: to }), row.template_lang!)
    text = withFooter(text, row.footer)

    const media = row.literal_media ?? (row.hash === null || row.type === null ? null : mediaKey({ hash: row.hash, type: row.type }))
    return { to, recipient_name: recipient.recipient_name, text, ...(media === null ? {} : { media }) }
}
