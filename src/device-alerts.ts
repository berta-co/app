// WhatsApp logged a device out: it has to be paired again.
import { db } from "../db"
import { reportError } from "./discord"
import { Notification } from "./notifications"
import { notifyUser } from "./push"

/**
 * Marks a device unpaired and records the email to its owner (sent by job/emails.ts), once: only the paired -> unpaired
 * transition does, so repeated logout events (or a device that was never paired) record nothing. Never throws.
 */
export async function markDeviceLoggedOut(deviceId: number): Promise<void> {
    try {
        const row = await db.transaction().execute(async (trx) => {
            const device = await trx
                .updateTable("devices")
                .set({ paired: false })
                .where("device_id", "=", deviceId)
                .where("paired", "=", true)
                .returning(["user_id", "name"])
                .executeTakeFirst()
            if (device) await trx.insertInto("notifications").values({ user_id: device.user_id, type: Notification.DeviceLoggedOut, data: { device_id: deviceId, name: device.name } }).execute()
            return device
        })
        if (row) void notifyUser(row.user_id, ["devices", "onboarding"]) // onboarding: with no paired device the user is back at pairing
    } catch (e) {
        console.error("device-alerts: logout handling failed:", e instanceof Error ? e.message : e)
        reportError("device logout handling", e)
    }
}
