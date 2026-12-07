// Schedules for WhatsApp groups: planned, sent to the group's id, paused and limited like contacts' schedules.
import { expect, test } from "bun:test"
import { db } from "../db"
import app from "./app"
import { DeviceNotPairedError, NotFoundError, addGroupSchedule, deleteGroup, deleteGroupSchedule, editGroupSchedule, getUsageHistory, listGroupSchedules, listSchedules, setGroupScheduleActive } from "./api"
import { pauseAll } from "./pause"
import { planAll } from "./planning"
import { getUsage } from "./quota"
import { pendingRuns, recordResult } from "./runs"
import { resolve, shouldSend } from "./should-send"
import { cookieFor, makeUser, quietConsole } from "./test-util"
import { makeProcessRun } from "../worker/process-run"

quietConsole()

async function seed() {
    const { user_id } = await makeUser()
    const { device_id } = await db.insertInto("devices").values({ user_id, name: "Phone", paired: true }).returning("device_id").executeTakeFirstOrThrow()
    const wa_id = `${Math.floor(Math.random() * 1e12)}@g.us`
    const { group_id } = await db.insertInto("groups").values({ user_id, device_id, wa_id, name: "Family" }).returning("group_id").executeTakeFirstOrThrow()
    const { template_id } = await db.insertInto("templates").values({ user_id, name: "t", body: "Hi {{name}} / {{first_name}}{{last_name}}!", lang: "en" }).returning("template_id").executeTakeFirstOrThrow()
    const input = { title: "Weekly", group_id, template_id, dtstart: "2099-01-01T09:00", rrule: "FREQ=WEEKLY" }
    return { user_id, device_id, group_id, template_id, wa_id, input }
}
const runsOf = (id: number) => db.selectFrom("run_at").selectAll().where("group_schedule_id", "=", id).execute()
/** The pending run, moved to now. */
async function makeDue(id: number) {
    const row = await db.updateTable("run_at").set({ at: new Date() }).where("group_schedule_id", "=", id).returning("run_at_id").executeTakeFirstOrThrow()
    return row.run_at_id
}

test("adding one plans its run on the group's device, and shows the message as sent", async () => {
    const s = await seed()
    const added = await addGroupSchedule(s.user_id, s.input)
    expect(added).toMatchObject({ title: "Weekly", group_name: "Family", device_id: s.device_id, device_name: "Phone", active: true, completed: false })
    expect(added.message).toStartWith("Hi Family / Family!")
    expect(added.next_run).not.toBeNull()
    expect(await runsOf(added.group_schedule_id)).toHaveLength(1)
    expect(await listGroupSchedules(s.user_id)).toHaveLength(1)
    // Not a contact's schedule, but it counts toward the same limit.
    expect(await listSchedules(s.user_id)).toEqual([])
    expect((await getUsage(s.user_id)).schedules.used).toBe(1)
    expect((await planAll(new Date(), { userId: s.user_id }))).toEqual([])
})

test("a due run is sent to the group's id and recorded under its name", async () => {
    const s = await seed()
    const { group_schedule_id } = await addGroupSchedule(s.user_id, s.input)
    const run_id = await makeDue(group_schedule_id)
    expect(await pendingRuns(new Date(), { deviceId: s.device_id })).toMatchObject([{ run_id, device_id: s.device_id }])
    const sent: [number, string, string][] = []
    await makeProcessRun({ connect: async () => {}, send: async (device_id, to, text) => (sent.push([device_id, to, text]), "id") })(run_id)
    expect(sent).toHaveLength(1)
    expect(sent[0]!.slice(0, 2)).toEqual([s.device_id, s.wa_id])
    expect(sent[0]![2]).toStartWith("Hi Family / Family!")
    const [item] = (await getUsageHistory(s.user_id, {})).items
    expect(item).toMatchObject({ group_schedule_id, schedule_id: null, title: "Weekly", contact_name: "Family", status: "sent" })
})

test("an unpaired device fails the run, and a paused schedule's run is dropped", async () => {
    const s = await seed()
    const { group_schedule_id } = await addGroupSchedule(s.user_id, s.input)
    const run_id = await makeDue(group_schedule_id)
    expect(await shouldSend(run_id)).toMatchObject({ run_id, device_id: s.device_id })
    await db.updateTable("devices").set({ paired: false }).where("device_id", "=", s.device_id).execute()
    expect(await shouldSend(run_id)).toBeNull()
    const [item] = (await getUsageHistory(s.user_id, {})).items
    expect(item).toMatchObject({ status: "failed", error: "device is not paired", contact_name: "Family" })
    await expect(addGroupSchedule(s.user_id, s.input)).rejects.toBeInstanceOf(DeviceNotPairedError)
    await expect(setGroupScheduleActive(s.user_id, { group_schedule_id, active: true })).rejects.toBeInstanceOf(DeviceNotPairedError)
})

test("pause drops the pending run, resume plans again; running out of credits pauses all", async () => {
    const s = await seed()
    const { group_schedule_id } = await addGroupSchedule(s.user_id, s.input)
    expect(await setGroupScheduleActive(s.user_id, { group_schedule_id, active: false })).toMatchObject({ active: false, next_run: null })
    expect(await runsOf(group_schedule_id)).toEqual([])
    expect((await setGroupScheduleActive(s.user_id, { group_schedule_id, active: true })).next_run).not.toBeNull()
    await pauseAll(s.user_id)
    expect((await listGroupSchedules(s.user_id))[0]).toMatchObject({ active: false, next_run: null })
    expect(await runsOf(group_schedule_id)).toEqual([])
})

test("editing re-plans; a run with a result stays", async () => {
    const s = await seed()
    const { group_schedule_id } = await addGroupSchedule(s.user_id, s.input)
    const run_id = await makeDue(group_schedule_id)
    await recordResult({ run_id, user_id: s.user_id }, { status: "failed", error: "x" })
    const edited = await editGroupSchedule(s.user_id, { ...s.input, group_schedule_id, title: "Daily", rrule: "FREQ=DAILY" })
    expect(edited).toMatchObject({ title: "Daily", rrule: "FREQ=DAILY" })
    expect(await runsOf(group_schedule_id)).toHaveLength(2)
})

test("another user's group, template or schedule is not found", async () => {
    const a = await seed()
    const b = await seed()
    await expect(addGroupSchedule(a.user_id, { ...a.input, group_id: b.group_id })).rejects.toBeInstanceOf(NotFoundError)
    await expect(addGroupSchedule(a.user_id, { ...a.input, template_id: b.template_id })).rejects.toBeInstanceOf(NotFoundError)
    const { group_schedule_id } = await addGroupSchedule(b.user_id, b.input)
    await expect(editGroupSchedule(a.user_id, { ...a.input, group_schedule_id })).rejects.toBeInstanceOf(NotFoundError)
    await expect(setGroupScheduleActive(a.user_id, { group_schedule_id, active: false })).rejects.toBeInstanceOf(NotFoundError)
    await expect(deleteGroupSchedule(a.user_id, { group_schedule_id })).rejects.toBeInstanceOf(NotFoundError)
    expect(await runsOf(group_schedule_id)).toHaveLength(1)
})

test("removing the group removes its schedules and runs", async () => {
    const s = await seed()
    const { group_schedule_id } = await addGroupSchedule(s.user_id, s.input)
    const run_id = await makeDue(group_schedule_id)
    const run = (await shouldSend(run_id))!
    await deleteGroup(s.user_id, { group_id: s.group_id })
    expect(await resolve(run)).toBeNull()
    expect(await listGroupSchedules(s.user_id)).toEqual([])
    expect(await runsOf(group_schedule_id)).toEqual([])
})

test("the web routes: add, list, pause, delete", async () => {
    const s = await seed()
    const call = (method: string, path: string, body?: unknown) => app.request(path, { method, headers: { cookie: cookieFor(s.user_id), "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined })
    const created = await call("POST", "/api/group-schedule", s.input)
    expect(created.status).toBe(201)
    const { group_schedule_id } = (await created.json()) as { group_schedule_id: number }
    expect((await call("PUT", `/api/group-schedule/${group_schedule_id}`, { ...s.input, title: "New" })).status).toBe(200)
    expect((await call("PUT", `/api/group-schedule/${group_schedule_id}/active`, { active: false })).status).toBe(200)
    expect(await (await call("GET", "/api/group-schedules")).json()).toMatchObject([{ title: "New", active: false }])
    expect((await call("DELETE", `/api/group-schedule/${group_schedule_id}`)).status).toBe(200)
})
