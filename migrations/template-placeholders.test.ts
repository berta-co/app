// migrations/2026-12-12-template-placeholders.sql, on a temporary `templates` table that shadows the real one, rolled back.
import { expect, test } from "bun:test"
import { sql } from "kysely"
import { db } from "../db"

const MIGRATION = await Bun.file(`${import.meta.dir}/2026-12-12-template-placeholders.sql`).text()

const CASES: [before: string, after: string][] = [
    ["Hi {{name}}, {{name}}!", "Hi {{full_name}}, {{full_name}}!"],
    ["Dear {{first_name}} {{last_name}},", "Dear {{full_name}},"],
    ["{{first_name}} and {{last_name}} are filled in for every contact, so one template works for everyone.", "{{first_name}} and {{full_name}} are filled in for every contact, so one template works for everyone."],
    ["{{first_name}} ו-{{last_name}} מתמלאים עבור כל איש קשר", "{{first_name}} ו-{{full_name}} מתמלאים עבור כל איש קשר"],
    ["{{first_name}} y {{last_name}} se completan con los datos de cada contacto", "{{first_name}} y {{full_name}} se completan con los datos de cada contacto"],
    // The last name alone has no replacement: left as it is.
    ["Mr. {{last_name}}", "Mr. {{last_name}}"],
    ["Meet {{first_name}} and {{last_name}}", "Meet {{first_name}} and {{last_name}}"],
    ["Plain {first_name}", "Plain {first_name}"],
]

class Rollback extends Error {}

test("renames the old placeholders, keeping the text each template sends", async () => {
    let bodies: string[] = []
    await db
        .transaction()
        .execute(async (trx) => {
            await sql`create temporary table templates (template_id int, body text) on commit drop`.execute(trx)
            for (const [i, [before]] of CASES.entries()) await sql`insert into pg_temp.templates values (${i}, ${before})`.execute(trx)
            await sql.raw(MIGRATION).execute(trx)
            await sql.raw(MIGRATION).execute(trx) // safe to run twice
            bodies = (await sql<{ body: string }>`select body from pg_temp.templates order by template_id`.execute(trx)).rows.map((r) => r.body)
            throw new Rollback()
        })
        .catch((e) => {
            if (!(e instanceof Rollback)) throw e
        })
    expect(bodies).toEqual(CASES.map(([, after]) => after))
})
