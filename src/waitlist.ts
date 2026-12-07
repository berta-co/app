// New accounts wait until there is room. `users.activated_at` is the only "active" state (NULL = waitlisted) and every
// gate reads it from the database; the limit is the one row of `waitlist`. Activation: at signup (activateNewUser) and by
// confirming an invitation (claimSpot; job/invite.ts sends them). Both hold that row's lock, so the limit cannot be passed.
import type { Transaction } from "kysely"
import { db, type Database } from "../db"

export async function isActive(userId: number): Promise<boolean> {
    const row = await db.selectFrom("users").select("activated_at").where("user_id", "=", userId).executeTakeFirst()
    return !!row?.activated_at
}

/** The device a user may pair: "waitlist" when they are not active, null when it is not theirs. */
export async function pairingDevice(user_id: number, device_id: number): Promise<{ paired: boolean } | "waitlist" | null> {
    if (!(await isActive(user_id))) return "waitlist"
    const device = await db.selectFrom("devices").select("paired").where("device_id", "=", device_id).where("user_id", "=", user_id).executeTakeFirst()
    return device ?? null
}

/** Locks the limit until the transaction ends and returns how many spots are free (negative when over the limit). */
async function freeSpots(trx: Transaction<Database>): Promise<number> {
    const { max_active_users } = await trx.selectFrom("waitlist").select("max_active_users").forUpdate().executeTakeFirstOrThrow()
    const { n } = await trx.selectFrom("users").select((eb) => eb.fn.countAll<string>().as("n")).where("activated_at", "is not", null).executeTakeFirstOrThrow()
    return max_active_users - Number(n)
}

/** A new account takes a free spot at once, ahead of anyone waiting. False: it waits for an invitation. */
export async function activateNewUser(userId: number, now = new Date()): Promise<boolean> {
    return db.transaction().execute(async (trx) => {
        if ((await freeSpots(trx)) <= 0) return false
        const res = await trx.updateTable("users").set({ activated_at: now }).where("user_id", "=", userId).where("activated_at", "is", null).executeTakeFirst()
        return Number(res.numUpdatedRows) > 0
    })
}

/** How many spots are free now (negative when over the limit). */
export const freeSpotCount = (): Promise<number> => db.transaction().execute(freeSpots)

/**
 * A waiting user confirms their invitation: first come, first served. "full": no spot is left, and they may be invited
 * again; "gone": no such account.
 */
export async function claimSpot(userId: number, now = new Date()): Promise<"activated" | "active" | "full" | "gone"> {
    return db.transaction().execute(async (trx) => {
        const spots = await freeSpots(trx)
        const user = await trx.selectFrom("users").select("activated_at").where("user_id", "=", userId).forUpdate().executeTakeFirst()
        if (!user) return "gone"
        if (user.activated_at) return "active"
        const change = spots > 0 ? { activated_at: now } : { invited_at: null, invite_sent: false }
        await trx.updateTable("users").set(change).where("user_id", "=", userId).execute()
        return spots > 0 ? "activated" : "full"
    })
}

export async function waitlistStatus(): Promise<{ max: number; active: number; waiting: number }> {
    const { max_active_users } = await db.selectFrom("waitlist").select("max_active_users").executeTakeFirstOrThrow()
    const row = await db
        .selectFrom("users")
        .select((eb) => [eb.fn.count<string>("activated_at").as("active"), eb.fn.countAll<string>().as("total")])
        .executeTakeFirstOrThrow()
    return { max: max_active_users, active: Number(row.active), waiting: Number(row.total) - Number(row.active) }
}

/** Lowering the limit removes nobody. */
export async function setMaxActive(max: number): Promise<void> {
    if (!Number.isInteger(max) || max < 0) throw new Error("the limit must be a whole number, 0 or more")
    await db.updateTable("waitlist").set({ max_active_users: max }).execute()
}
