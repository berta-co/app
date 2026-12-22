// The Space objects and what references them: `media` rows (template images) and `run_at.media` of pending runs (one-time sends).
// Several rows may point at one object (identical images, the welcome image), so every upload and delete of an object happens
// under a per-object advisory lock, held until its row change is committed.
import { sql, type Kysely, type Transaction } from "kysely"
import { config } from "../config"
import { GREETING_DESIGNS, greetingImage } from "./greeting-options"
import { db, type Database } from "../db"
import { mediaKey, space as realSpace, type MediaRef, type Space } from "./media"
import { hasResult } from "./runs"

/** Held until the transaction ends. Take it before touching `media` rows of this object (one lock order, no deadlocks). */
export const lockMedia = (trx: Transaction<Database>, m: MediaRef) => sql`select pg_advisory_xact_lock(3, hashtext(${mediaKey(m)}))`.execute(trx)

/** The pictures that are ours, not a user's: the welcome template's and the greeting designs'. Kept with no row pointing at them. */
export const isShared = (m: MediaRef) => [config.media.welcome, ...Object.values(GREETING_DESIGNS).flat().map(greetingImage)].some((s) => mediaKey(s) === mediaKey(m))

/** The keys among `keys` that a run still to be sent has as its image: once a run has its result, it needs it no more. */
export async function pendingImages(executor: Kysely<Database> | Transaction<Database>, keys: string[]): Promise<string[]> {
    const rows = await executor
        .selectFrom("run_at")
        .select("media")
        .distinct()
        .where("media", "in", keys)
        .where(({ not }) => not(hasResult))
        .execute()
    return rows.map((r) => r.media!)
}

const queued = async (trx: Transaction<Database>, m: MediaRef) => (await pendingImages(trx, [mediaKey(m)])).length > 0

/** Deletes the object if no row points at it (never a shared picture). Returns whether it was deleted. */
export async function deleteIfUnused(m: MediaRef, space: Space = realSpace): Promise<boolean> {
    if (isShared(m)) return false
    return db.transaction().execute(async (trx) => {
        await lockMedia(trx, m)
        if (await trx.selectFrom("media").select("hash").where("hash", "=", m.hash).where("type", "=", m.type).limit(1).executeTakeFirst()) return false
        if (await queued(trx, m)) return false
        await space.delete(mediaKey(m))
        return true
    })
}

/**
 * Removes a template's image: the object first (unless another row uses it), then the row. If the Space fails the row stays.
 * Returns false when the template has no image.
 */
export async function removeTemplateMedia(userId: number, template_id: number): Promise<boolean> {
    return db.transaction().execute(async (trx) => {
        const row = () => trx.selectFrom("media").select(["hash", "type"]).where("user_id", "=", userId).where("template_id", "=", template_id)
        const m = await row().executeTakeFirst()
        if (!m) return false
        await lockMedia(trx, m)
        // Re-read under the lock: a concurrent upload may have replaced the image meanwhile (its own cleanup handles ours).
        const now = await row().forUpdate().executeTakeFirst()
        if (!now || mediaKey(now) !== mediaKey(m)) return false
        const other = await trx
            .selectFrom("media")
            .select("hash")
            .where("hash", "=", m.hash)
            .where("type", "=", m.type)
            .where((eb) => eb.not(eb.and([eb("user_id", "=", userId), eb("template_id", "=", template_id)])))
            .limit(1)
            .executeTakeFirst()
        if (!other && !isShared(m) && !(await queued(trx, m))) await realSpace.delete(mediaKey(m))
        await trx.deleteFrom("media").where("user_id", "=", userId).where("template_id", "=", template_id).execute()
        return true
    })
}
