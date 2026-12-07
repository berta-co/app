import { initAuthCreds, proto, type AuthenticationCreds, type AuthenticationState, type SignalDataTypeMap } from "@whiskeysockets/baileys"
import { db, fromStored, toStored, type SignalType, type SignalValue } from "../db"

/** The tail of every device's write chain that has not landed yet. */
const pending = new Set<Promise<unknown>>()

/** Resolves when the queued creds and key writes of all devices have landed (the worker's shutdown). */
export const flushAuthWrites = async () => {
    while (pending.size) await Promise.all(pending)
}

export type DbAuthState = {
    deviceId: number
    state: AuthenticationState
    /** Persist `state.creds` (serialized per device so writes cannot reorder). */
    saveCreds: () => Promise<void>
    /** Resolves when all queued writes have landed. */
    flush: () => Promise<void>
}

/**
 * Starts a (re-)pairing of an existing device: fresh creds, old signal keys wiped, `paired = false`.
 * Returns the Postgres-backed auth state to hand to Baileys.
 */
export const resetDevice = async (device_id: number): Promise<DbAuthState> => {
    const creds = initAuthCreds()
    await db.transaction().execute(async (trx) => {
        await trx.deleteFrom("signal").where("device_id", "=", device_id).execute()
        await trx.updateTable("devices").set({ creds: toStored(creds), paired: false }).where("device_id", "=", device_id).execute()
    })
    return dbAuthState(device_id, creds)
}

/** Loads the Postgres-backed auth state of a device, or null if there is no such device or it was never paired. */
export const loadDevice = async (device_id: number): Promise<DbAuthState | null> => {
    const row = await db.selectFrom("devices").select("creds").where("device_id", "=", device_id).executeTakeFirst()
    if (!row?.creds) return null
    return dbAuthState(device_id, fromStored<AuthenticationCreds>(row.creds))
}

const dbAuthState = (deviceId: number, creds: AuthenticationCreds): DbAuthState => {
    // Per-device write chain: creds and key writes are applied in the order Baileys emitted them.
    let chain: Promise<unknown> = Promise.resolve()
    const enqueue = <T>(fn: () => Promise<T>): Promise<T> => {
        const next = chain.then(fn)
        const tail: Promise<unknown> = next.catch(() => { }).then(() => pending.delete(tail))
        chain = tail
        pending.add(tail)
        return next
    }

    const state: AuthenticationState = {
        creds,
        keys: {
            get: async (type, ids) => {
                const out: { [id: string]: SignalDataTypeMap[typeof type] } = {}
                if (ids.length === 0) return out
                const rows = await db
                    .selectFrom("signal")
                    .select(["key_id", "value"])
                    .where("device_id", "=", deviceId)
                    .where("type", "=", type)
                    .where("key_id", "in", ids)
                    .execute()
                for (const r of rows) {
                    let value: any = fromStored(r.value as any)
                    if (type === "app-state-sync-key" && value) value = proto.Message.AppStateSyncKeyData.fromObject(value)
                    out[r.key_id] = value
                }
                return out
            },
            set: (data) =>
                enqueue(() =>
                    db.transaction().execute(async (trx) => {
                        for (const type of Object.keys(data) as SignalType[]) {
                            const entries = Object.entries(data[type] ?? {})
                            const upserts = entries.filter(([, v]) => v != null)
                            const deletes = entries.filter(([, v]) => v == null).map(([id]) => id)
                            if (upserts.length) {
                                await trx
                                    .insertInto("signal")
                                    .values(upserts.map(([key_id, v]) => ({ device_id: deviceId, type, key_id, value: toStored(v) as SignalValue })))
                                    .onConflict((oc) => oc.columns(["device_id", "type", "key_id"]).doUpdateSet((eb) => ({ value: eb.ref("excluded.value") })))
                                    .execute()
                            }
                            if (deletes.length) {
                                await trx.deleteFrom("signal").where("device_id", "=", deviceId).where("type", "=", type).where("key_id", "in", deletes).execute()
                            }
                        }
                    }),
                ),
        },
    }

    return {
        deviceId,
        state,
        saveCreds: () =>
            enqueue(async () => {
                await db.updateTable("devices").set({ creds: toStored(state.creds) }).where("device_id", "=", deviceId).execute()
            }),
        flush: () => enqueue(async () => { }),
    }
}
