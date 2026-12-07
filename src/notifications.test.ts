import { expect, setDefaultTimeout, test } from "bun:test"
import { db } from "../db"
import { Notification, claimNotification, clearNotifications } from "./notifications"
import { makeUser } from "./test-util"

setDefaultTimeout(60_000)

const rows = async (user_id: number) => db.selectFrom("notifications").select("type").where("user_id", "=", user_id).execute()

test("claimNotification: once per type, blockedBy and within, atomic under concurrency", async () => {
    const u = await makeUser()
    const results = await Promise.all(Array.from({ length: 5 }, () => claimNotification(u.user_id, Notification.LowCredits)))
    expect(results.filter(Boolean)).toHaveLength(1)
    expect(await claimNotification(u.user_id, Notification.MessageSkipped)).toBe(true) // other type is independent
    expect(await claimNotification(u.user_id, Notification.MessageSkipped, { blockedBy: [Notification.LowCredits] })).toBe(false)
    await db.updateTable("notifications").set({ created_at: new Date(Date.now() - 2 * 86_400_000) }).where("user_id", "=", u.user_id).execute()
    expect(await claimNotification(u.user_id, Notification.MessageSkipped, { within: "1 day" })).toBe(true)
    await clearNotifications(u.user_id, [Notification.LowCredits, Notification.MessageSkipped])
    expect(await rows(u.user_id)).toEqual([])
})
