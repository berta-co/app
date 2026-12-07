import { expect, test } from "bun:test"
import { sql } from "kysely"
import { db } from "../db"
import { mediaHash, memorySpace } from "../src/media"
import { migrateMedia } from "./migrate-media-hash"

// Runs against the old table shape in a schema of its own, so the real `media` table is untouched.
test("copies images under their hash and rewrites the rows; the dry run changes no data", async () => {
    await db.connection().execute(async (conn) => {
        await sql`create schema media_migration`.execute(conn)
        try {
            await sql`set search_path to media_migration`.execute(conn)
            await sql.raw(`create table media (media_id text not null check (media_id ~ '^[A-Za-z0-9]{10}$'), user_id int not null, template_id int not null,
                primary key (user_id, template_id), unique (user_id, media_id)); create index media_media_id_idx on media (media_id);
                insert into media values ('WelcomeImg', 1, 1), ('abcdefghij', 1, 2), ('klmnopqrst', 2, 3), ('goneGone00', 2, 4)`).execute(conn)
            const from = memorySpace()
            const to = memorySpace()
            const same = new Uint8Array([7, 7])
            await from.put("media/abcdefghij.avif", same)
            await from.put("media/klmnopqrst.avif", same) // identical images, two names
            const welcome = new Uint8Array([1])
            // The connection is already pinned, so the migration's transaction runs in this schema.
            const dry = await migrateMedia(conn, from, to, welcome, false)
            expect(dry.missing).toEqual(["goneGone00"])
            expect([...to.objects.keys()].sort()).toEqual([`${mediaHash(same)}.avif`, `${mediaHash(welcome)}.avif`].sort())
            expect((await sql<any>`select * from media`.execute(conn)).rows[0]).toHaveProperty("media_id")

            await migrateMedia(conn, from, to, welcome, true)
            const { rows } = await sql<any>`select user_id, template_id, hash, type from media order by template_id`.execute(conn)
            expect(rows.map((r) => [r.template_id, r.hash, r.type])).toEqual([[1, mediaHash(welcome), "avif"], [2, mediaHash(same), "avif"], [3, mediaHash(same), "avif"]])
            expect(from.objects.size).toBe(2) // the old bucket is only read
        } finally {
            await sql`set search_path to public`.execute(conn)
            await sql`drop schema media_migration cascade`.execute(conn)
        }
    })
})
