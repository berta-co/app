// One-off move from the DO Space to content-hash names in the R2 bucket (2026-11-25). Re-runnable.
//   bun scripts/migrate-media-hash.ts           copy every image of wacron-media to R2; the database is untouched
//   bun scripts/migrate-media-hash.ts --apply   copy again (catches new uploads), then change the `media` table; deploy right after
// The old Space (read with SPACES_KEY / SPACES_SECRET) is never written to or deleted from.
import { sql, type Kysely } from "kysely"
import { config } from "../config"
import { db } from "../db"
import { encodeImage, mediaHash, mediaKey, s3Space, type Space } from "../src/media"

const oldKey = (media_id: string) => `media/${media_id}.avif`

export async function migrateMedia(database: Kysely<any>, from: Space, to: Space, welcomeAvif: Uint8Array, apply: boolean) {
    return database.transaction().execute(async (trx) => {
        // No uploads between reading the rows and changing the table.
        if (apply) await sql`lock table media in access exclusive mode`.execute(trx)
        const { rows } = await sql<{ media_id: string }>`select distinct media_id from media`.execute(trx)
        const welcome = mediaHash(welcomeAvif)
        await to.put(mediaKey({ hash: welcome, type: "avif" }), welcomeAvif)
        const moved = new Map<string, string>([["WelcomeImg", welcome]])
        const missing: string[] = []
        for (const { media_id } of rows) {
            if (moved.has(media_id)) continue
            const body = await from.get(oldKey(media_id))
            if (!body) {
                missing.push(media_id)
                continue
            }
            const hash = mediaHash(body)
            await to.put(mediaKey({ hash, type: "avif" }), body)
            moved.set(media_id, hash)
        }
        if (apply) {
            await sql`alter table media add column hash text, add column type text`.execute(trx)
            for (const [media_id, hash] of moved) await sql`update media set hash = ${hash}, type = 'avif' where media_id = ${media_id}`.execute(trx)
            // Rows whose object is already gone could never be sent.
            await sql`delete from media where hash is null`.execute(trx)
            await sql`alter table media drop column media_id`.execute(trx) // also drops its check, unique constraint and index
            await sql`alter table media drop constraint if exists media_user_id_template_id_key`.execute(trx) // duplicates the primary key
            await sql
                .raw(`alter table media alter column hash set not null, alter column type set not null,
                      add check (hash ~ '^[0-9A-Za-z]{16}$'), add check (type in ('avif', 'jpg', 'png', 'webp'));
                      create index media_hash_idx on media (hash, type)`)
                .execute(trx)
        }
        return { copied: moved.size, missing }
    })
}

if (import.meta.main) {
    const apply = process.argv.includes("--apply")
    const welcome = await encodeImage(new Uint8Array(await Bun.file(new URL("../assets/welcome.png", import.meta.url)).arrayBuffer()))
    if (mediaHash(welcome) !== config.media.welcome.hash) throw new Error("config.media.welcome does not match assets/welcome.png")
    const old = s3Space({ endpoint: "https://nyc3.digitaloceanspaces.com", bucket: "wacron-media", region: "nyc3", accessKeyId: process.env.SPACES_KEY, secretAccessKey: process.env.SPACES_SECRET })
    const r = await migrateMedia(db, old, s3Space(), welcome, apply)
    console.log(`copied ${r.copied} images; missing in the old bucket: ${r.missing.join(", ") || "none"}; database ${apply ? "migrated" : "unchanged"}`)
    process.exit(0)
}
