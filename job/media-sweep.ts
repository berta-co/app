// Deletes Space objects that nothing references (no `media` row, no pending one-time send): sent one-time images,
// uploads never sent, leftovers of crashes and of cascades that bypass the API (e.g. a deleted user). Objects younger
// than an hour are kept, they may belong to an upload still in flight or still waiting for its send_message.
import { config } from "../config"
import { db } from "../db"
import { MEDIA_KEY, mediaKey, space as realSpace, type MediaRef, type Space } from "../src/media"
import { deleteIfUnused, pendingImages } from "../src/media-store"
import { MEDIA_MIN_AGE_MS } from "../src/limits"
import { runJob } from "../src/job"

export async function sweepMedia(now = new Date(), space: Space = realSpace): Promise<{ deleted: string[] }> {
    const candidates = (await space.list("")).flatMap((o): MediaRef[] => {
        if (!MEDIA_KEY.test(o.key) || o.key === mediaKey(config.media.welcome) || now.getTime() - o.lastModified.getTime() <= MEDIA_MIN_AGE_MS) return []
        const [hash, type] = o.key.split(".") as [string, MediaRef["type"]]
        return [{ hash, type }]
    })
    if (candidates.length === 0) return { deleted: [] }
    const live = new Set((await db.selectFrom("media").select(["hash", "type"]).where("hash", "in", candidates.map((c) => c.hash)).execute()).map(mediaKey))
    for (const key of await pendingImages(db, candidates.map(mediaKey))) live.add(key)
    const deleted: string[] = []
    // deleteIfUnused re-checks under the object's lock: an upload of the same image may be in flight.
    for (const c of candidates) if (!live.has(mediaKey(c)) && (await deleteIfUnused(c, space))) deleted.push(mediaKey(c))
    return { deleted }
}

if (import.meta.main) await runJob("media-sweep", () => sweepMedia())
