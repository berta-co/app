import { expect, setDefaultTimeout, test } from "bun:test"
import { db } from "../db"
import { seedSchedule } from "./test-seed"
import { DeviceNotPairedError, NotFoundError, addSchedule, addSchedules, editSchedule, setScheduleActive } from "./api"
import { makeUser } from "./test-util"

setDefaultTimeout(30_000)

/** A schedule on a paired device, plus a second device that was never paired. */
async function setup() {
    const s = await seedSchedule()
    const unpaired = await db.insertInto("devices").values({ user_id: s.user_id, name: "new" }).returning("device_id").executeTakeFirstOrThrow()
    const spec = { title: "Birthday", device_id: s.device_id, contact_id: s.contact_id, template_id: s.template_id, dtstart: "2031-05-05T09:00:00", rrule: "FREQ=YEARLY" }
    return { ...s, spec, unpaired: unpaired.device_id }
}
const unpair = (device_id: number) => db.updateTable("devices").set({ paired: false }).where("device_id", "=", device_id).execute()
const schedules = (user_id: number) => db.selectFrom("schedules").select(["schedule_id", "device_id", "title", "active"]).where("user_id", "=", user_id).orderBy("schedule_id").execute()

test("a schedule cannot be added on an unpaired device", async () => {
    const s = await setup()
    await expect(addSchedule(s.user_id, { ...s.spec, device_id: s.unpaired })).rejects.toBeInstanceOf(DeviceNotPairedError)
    expect(await schedules(s.user_id)).toHaveLength(1)
})

test("a batch skips the specs on an unpaired device and creates the rest", async () => {
    const s = await setup()
    const res = await addSchedules(s.user_id, { schedules: [{ ...s.spec, device_id: s.unpaired }, s.spec] })
    expect(res.invalid).toEqual([{ index: 0, error: "device is not paired" }])
    expect(res.created).toHaveLength(1)
})

test("a schedule cannot be edited onto an unpaired device", async () => {
    const s = await setup()
    await expect(editSchedule(s.user_id, { ...s.spec, schedule_id: s.schedule_id, device_id: s.unpaired })).rejects.toBeInstanceOf(DeviceNotPairedError)
    expect((await schedules(s.user_id))[0]!.device_id).toBe(s.device_id)
})

test("resuming needs a paired device and changes nothing without one; pausing does not", async () => {
    const s = await setup()
    await unpair(s.device_id)
    expect((await setScheduleActive(s.user_id, { schedule_id: s.schedule_id, active: false })).active).toBe(false)
    await expect(setScheduleActive(s.user_id, { schedule_id: s.schedule_id, active: true })).rejects.toBeInstanceOf(DeviceNotPairedError)
    expect((await schedules(s.user_id))[0]).toMatchObject({ active: false })
    expect(await db.selectFrom("run_at").select("run_at_id").where("schedule_id", "=", s.schedule_id).execute()).toEqual([])
})

test("another user's unpaired device is not found, not reported as unpaired", async () => {
    const s = await setup()
    const other = await makeUser()
    await expect(addSchedule(other.user_id, { ...s.spec, device_id: s.unpaired })).rejects.toBeInstanceOf(NotFoundError)
    await expect(setScheduleActive(other.user_id, { schedule_id: s.schedule_id, active: true })).rejects.toBeInstanceOf(NotFoundError)
})
