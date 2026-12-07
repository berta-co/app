import { expect, test } from "bun:test"
import { ValidationError, addSchedule, addSchedules, listSchedules } from "./api"
import { seedSchedule } from "./test-seed"
import { ZodError } from "zod"

const base = async () => {
    const s = await seedSchedule()
    return { user_id: s.user_id, input: { title: "t", device_id: s.device_id, contact_id: s.contact_id, template_id: s.template_id, dtstart: "2031-05-05T09:00" } }
}

test("MINUTELY and SECONDLY rules are rejected", async () => {
    const { user_id, input } = await base()
    for (const rrule of ["FREQ=MINUTELY", "FREQ=SECONDLY;INTERVAL=5", "FREQ=MINUTELY;INTERVAL=30"])
        await expect(addSchedule(user_id, { ...input, rrule })).rejects.toBeInstanceOf(ZodError)
})

test("HOURLY is the most frequent allowed", async () => {
    const { user_id, input } = await base()
    await addSchedule(user_id, { ...input, rrule: "FREQ=HOURLY" })
})

test("a rule with a bad value is rejected with the reason", async () => {
    const { user_id, input } = await base()
    const error = await addSchedule(user_id, { ...input, rrule: "FREQ=DAILY;BYMONTH=13" }).catch((e) => e)
    expect(error).toBeInstanceOf(ZodError)
    expect(error.issues[0].message).toBe("BYMONTH must be 1 to 12")
})

test("rules that never match are rejected quickly, a whole batch of them too", async () => {
    const { user_id, input } = await base()
    const rrule = "FREQ=HOURLY;BYMONTH=2;BYMONTHDAY=30"
    const t = performance.now()
    await expect(addSchedule(user_id, { ...input, rrule })).rejects.toBeInstanceOf(ValidationError)
    expect(performance.now() - t).toBeLessThan(500)
    const batch = await addSchedules(user_id, { schedules: Array.from({ length: 100 }, () => ({ ...input, rrule })) })
    expect(batch.invalid).toHaveLength(100)
    expect(batch.created).toEqual([])
    expect(performance.now() - t).toBeLessThan(3000)
})

test("a stored rule the app cannot read is still listed, with its text", async () => {
    const s = await seedSchedule({ dtstart: "2031-05-05T09:00:00", rrule: "FREQ=DAILY;BYMONTH=13" })
    const [row] = await listSchedules(s.user_id)
    expect(row!.description).toBe("Rule FREQ=DAILY;BYMONTH=13, starting 2031-05-05 at 09:00")
})
