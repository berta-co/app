import { expect, test } from "bun:test"
import { sql } from "kysely"
import { db } from "../db"
import { seedSchedule } from "../src/test-seed"

test("new columns exist with defaults", async () => {
    const s = await seedSchedule()
    const sched = await db.selectFrom("schedules").select("completed").where("schedule_id", "=", s.schedule_id).executeTakeFirstOrThrow()
    expect(sched.completed).toBe(false)
})

test("media: one image per template, removed with the template", async () => {
    const s = await seedSchedule()
    const m = () => db.insertInto("media").values({ hash: "schemaImage00001", type: "avif", user_id: s.user_id, template_id: s.template_id }).execute()
    await m()
    await expect(m()).rejects.toThrow()
    await db.deleteFrom("templates").where("template_id", "=", s.template_id).execute()
    expect(await db.selectFrom("media").selectAll().where("template_id", "=", s.template_id).execute()).toHaveLength(0)
})

test("birthdays table is gone", async () => {
    const r = await sql<{ t: string | null }>`select to_regclass('public.birthdays')::text as t`.execute(db)
    expect(r.rows[0]!.t).toBeNull()
})
