import { expect, setDefaultTimeout, test } from "bun:test"
import { db } from "../db"
import { mediaKey, memorySpace } from "../src/media"
import { seedOneTime, seedSchedule } from "../src/test-seed"
import { makeUser } from "../src/test-util"
import { sweepMedia } from "./media-sweep"

setDefaultTimeout(60_000)
const HOUR = 3_600_000
const put = (space: ReturnType<typeof memorySpace>, key: string, ageMs: number) => space.objects.set(key, { body: new Uint8Array([1]), lastModified: new Date(Date.now() - ageMs) })

test("removes old orphans only", async () => {
    const space = memorySpace()
    const u = await makeUser()
    const t = await db.insertInto("templates").values({ user_id: u.user_id, name: "t", body: "b", lang: "en" }).returning("template_id").executeTakeFirstOrThrow()
    const used = { hash: "usedImage0000001", type: "avif" as const }
    await db.insertInto("media").values({ ...used, user_id: u.user_id, template_id: t.template_id }).execute()
    put(space, mediaKey(used), 5 * HOUR) // has a row
    put(space, "orphanOld0000001.avif", 5 * HOUR) // old orphan
    put(space, "orphanNew0000002.avif", HOUR / 2) // young orphan: maybe an upload in flight
    put(space, "short.avif", 5 * HOUR) // not ours
    put(space, "media/orphanOth3000003.avif", 5 * HOUR) // not a media name
    const r = await sweepMedia(new Date(), space)
    expect(r.deleted).toEqual(["orphanOld0000001.avif"])
    expect([...space.objects.keys()].sort()).toEqual([mediaKey(used), "orphanNew0000002.avif", "short.avif", "media/orphanOth3000003.avif"].sort())
})

test("the sweeper keeps a pending one-time image and removes a sent one", async () => {
    const space = memorySpace()
    const s = await seedSchedule()
    const images = { pending: "pendingImage0001.avif", sent: "sentImage0000001.avif", failed: "failedImage00001.avif", missed: "missedImage00001.avif" }
    for (const [status, media] of Object.entries(images)) {
        put(space, media, 5 * HOUR)
        const run_at_id = await seedOneTime(s, { media })
        if (status !== "pending") await db.insertInto("sent").values({ run_at_id, user_id: s.user_id, status: status as "sent" | "failed" | "missed" }).execute()
    }
    const r = await sweepMedia(new Date(), space)
    expect(r.deleted.sort()).toEqual([images.failed, images.missed, images.sent])
    expect([...space.objects.keys()]).toEqual([images.pending])
})
