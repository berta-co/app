import { expect, setDefaultTimeout, test } from "bun:test"
import { db } from "../db"
import { seedSchedule } from "../src/test-seed"
import { flushAuthWrites, resetDevice } from "./authstate"

setDefaultTimeout(60_000)

test("flushAuthWrites resolves once every device's queued creds and keys are in the database", async () => {
    const s = await seedSchedule()
    const auth = await resetDevice(s.device_id)
    let landed = 0
    for (let i = 0; i < 20; i++) void auth.state.keys.set({ "pre-key": { [`k${i}`]: { public: new Uint8Array([i]), private: new Uint8Array([i]) } } })
    auth.state.creds.nextPreKeyId = 4242
    void auth.saveCreds().then(() => landed++)
    await flushAuthWrites()
    expect(landed).toBe(1)
    const keys = await db.selectFrom("signal").select("key_id").where("device_id", "=", s.device_id).execute()
    expect(keys.length).toBe(20)
    const { creds } = await db.selectFrom("devices").select("creds").where("device_id", "=", s.device_id).executeTakeFirstOrThrow()
    expect((creds as { nextPreKeyId: number }).nextPreKeyId).toBe(4242)
})
