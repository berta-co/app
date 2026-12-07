import { sql } from "kysely"
import { db } from "../db"
import { makeUser } from "./test-util"

/** A run of a schedule at `at`, pending until it gets a `sent` row. Returns its run_at_id. */
export async function seedRun(s: { user_id: number; schedule_id: number }, at: Date) {
    const run = await db.insertInto("run_at").values({ user_id: s.user_id, schedule_id: s.schedule_id, at }).returning("run_at_id").executeTakeFirstOrThrow()
    return run.run_at_id
}

/** A user with a paired device, contact, template and schedule. `runAt` (if given) also creates a pending run at that time. */
export async function seedSchedule(opts: { rrule?: string; dtstart?: Date | string; runAt?: Date | null; paired?: boolean; body?: string; user_id?: number } = {}) {
    const user_id = opts.user_id ?? (await makeUser()).user_id
    const device = await db.insertInto("devices").values({ user_id, name: "d", paired: opts.paired ?? true }).returning("device_id").executeTakeFirstOrThrow()
    const contact = await db.insertInto("contacts").values({ user_id, first_name: "Ann", last_name: "Lee", phone: `9${Math.floor(Math.random() * 1e9)}` }).returning("contact_id").executeTakeFirstOrThrow()
    const template = await db.insertInto("templates").values({ user_id, name: "t", body: opts.body ?? "Hi {{first_name}}", lang: "en" }).returning("template_id").executeTakeFirstOrThrow()
    const schedule = await db
        .insertInto("schedules")
        .values({
            user_id,
            device_id: device.device_id,
            contact_id: contact.contact_id,
            template_id: template.template_id,
            dtstart: opts.dtstart ?? sql<Date>`now() AT TIME ZONE 'UTC'`,
            rrule: opts.rrule ?? "FREQ=DAILY;COUNT=1",
        })
        .returning("schedule_id")
        .executeTakeFirstOrThrow()
    if (opts.runAt) await seedRun({ user_id, schedule_id: schedule.schedule_id }, opts.runAt)
    return { user_id, schedule_id: schedule.schedule_id, device_id: device.device_id, contact_id: contact.contact_id, template_id: template.template_id }
}

/** A one-time message from the device to the contact, due now unless `at` says otherwise. Returns its run_at_id. */
export async function seedOneTime(s: { user_id: number; device_id: number; contact_id: number }, values: { at?: Date; body?: string; media?: string } = {}) {
    const run = await db
        .insertInto("run_at")
        .values({ user_id: s.user_id, device_id: s.device_id, contact_id: s.contact_id, body: "Once", at: new Date(), ...values })
        .returning("run_at_id")
        .executeTakeFirstOrThrow()
    return run.run_at_id
}
