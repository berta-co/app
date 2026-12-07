import { afterEach, beforeEach, expect, setDefaultTimeout, spyOn, test, type Mock } from "bun:test"
import { CreditSource, db } from "../db"
import { MESSAGE_FOOTER } from "../src/footer"
import { memorySpace, setSpace } from "../src/media"
import { seedRun, seedSchedule } from "../src/test-seed"
import { failWrites } from "../src/test-util"
import { makeProcessRun, SendError, type SendText } from "./process-run"

setDefaultTimeout(60_000)

let space = memorySpace()
/** What a failure logs is expected here: kept out of the test output. */
let logged: Mock<typeof console.error>
beforeEach(() => {
    setSpace((space = memorySpace()))
    logged = spyOn(console, "error").mockImplementation(() => {})
})
afterEach(() => {
    logged.mockRestore()
    setSpace(undefined)
})

const IMAGE = "processImage0001.avif"
const text = `Hi Ann\n\n${MESSAGE_FOOTER}`

const runOf = (run_at_id: number) => db.selectFrom("run_at").selectAll().where("run_at_id", "=", run_at_id).executeTakeFirstOrThrow()
const resultsOf = (user_id: number) => db.selectFrom("sent").select(["run_at_id", "status", "error"]).where("user_id", "=", user_id).execute()
const phoneOf = async (contact_id: number) => (await db.selectFrom("contacts").select("phone").where("contact_id", "=", contact_id).executeTakeFirstOrThrow()).phone
const activeOf = async (schedule_id: number) => (await db.selectFrom("schedules").select("active").where("schedule_id", "=", schedule_id).executeTakeFirstOrThrow()).active

/** A schedule with a pending run due now; `image` gives its template one (the object itself is not stored). */
async function due({ image = false } = {}) {
    const s = await seedSchedule()
    if (image) await db.insertInto("media").values({ hash: IMAGE.split(".")[0]!, type: "avif", user_id: s.user_id, template_id: s.template_id }).execute()
    return { s, run_id: await seedRun(s, new Date()) }
}

/** A processor over fakes that note their calls, in order, in `calls`. */
function setup(fakes: { connect?: () => Promise<void>; send?: SendText; retryMs?: number[]; mediaTimeoutMs?: number } = {}) {
    const calls: unknown[][] = []
    const process = makeProcessRun({
        connect: async (device_id) => {
            calls.push(["connect", device_id])
            await fakes.connect?.()
        },
        send: async (device_id, to, body, image) => {
            calls.push(["send", device_id, to, body, ...(image ? [[...image]] : [])])
            return fakes.send ? fakes.send(device_id, to, body, image) : "WA1"
        },
        retryMs: fakes.retryMs ?? [10],
        mediaTimeoutMs: fakes.mediaTimeoutMs,
    })
    const sends = () => calls.filter((c) => c[0] === "send").length
    return { calls, process, sends }
}

const fail = (e: unknown) => async (): Promise<never> => {
    throw e
}

test("sends and records the text and recipient", async () => {
    const { s, run_id } = await due()
    const phone = await phoneOf(s.contact_id)
    const t = setup()
    await t.process(run_id)
    expect(t.calls).toEqual([["connect", s.device_id], ["send", s.device_id, phone, text]])
    expect(await resultsOf(s.user_id)).toEqual([{ run_at_id: run_id, status: "sent", error: null }])
    expect(await runOf(run_id)).toMatchObject({ recipient_name: "Ann Lee", recipient_phone: phone, body: text })
})

test("the image is fetched and passed to send", async () => {
    const { s, run_id } = await due({ image: true })
    await space.put(IMAGE, new Uint8Array([1, 2, 3]))
    const t = setup()
    await t.process(run_id)
    expect(t.calls[1]).toEqual(["send", s.device_id, await phoneOf(s.contact_id), text, [1, 2, 3]])
})

test("a run that is not to be sent connects nothing", async () => {
    const { s, run_id } = await due()
    await db.updateTable("schedules").set({ active: false }).where("schedule_id", "=", s.schedule_id).execute()
    const t = setup()
    await t.process(run_id)
    expect(t.calls).toEqual([])
    expect(await resultsOf(s.user_id)).toEqual([])
})

type Case = { image?: boolean; connect?: () => Promise<void>; send?: SendText; spaceDown?: boolean; error?: string; sends: number }
const cases: Record<string, Case> = {
    "connect fails": { connect: fail(new SendError("session_unavailable", "could not connect in time", true)), sends: 0 },
    "the database is down on connect": { connect: fail(new Error("db down")), sends: 0 },
    "image store down": { image: true, spaceDown: true, sends: 0 },
    "send says session_unavailable": { send: fail(new SendError("session_unavailable", "connection closed", true)), sends: 1 },
    "image gone": { image: true, error: "media_missing: image not found", sends: 0 },
    "logged out on connect": { connect: fail(new SendError("device_unpaired", "WhatsApp logged this device out", false)), error: "device_unpaired: WhatsApp logged this device out", sends: 0 },
    "send_timeout": { send: fail(new SendError("send_timeout", "no confirmation from WhatsApp", false)), error: "send_timeout: no confirmation from WhatsApp", sends: 1 },
    "rejected": { send: fail(new SendError("rejected", "WhatsApp refused the message (463)", false)), error: "rejected: WhatsApp refused the message (463)", sends: 1 },
    "unknown error from send": { send: fail(new Error("kaboom")), error: "internal: kaboom", sends: 1 },
    // Anything thrown after the hand-over has to end up as a result, whatever it holds.
    "an error that cannot be printed": { send: fail(Object.create(null)), error: "internal: unknown error", sends: 1 },
    "an error the database cannot store": { send: fail(new Error("bad\0byte")), error: "internal: badbyte", sends: 1 },
}

test.each([
    ["connect fails", "pending"],
    ["the database is down on connect", "pending"],
    ["image store down", "pending"],
    ["send says session_unavailable", "pending"],
    ["image gone", "failed"],
    ["logged out on connect", "failed"],
    ["send_timeout", "failed"],
    ["rejected", "failed"],
    ["unknown error from send", "failed"],
    ["an error that cannot be printed", "failed"],
    ["an error the database cannot store", "failed"],
])("%s -> %s", async (name, status) => {
    const c = cases[name]!
    const { s, run_id } = await due({ image: c.image })
    if (c.spaceDown) space.get = fail(new Error("space down"))
    const t = setup({ connect: c.connect, send: c.send })
    if (status === "pending") {
        await expect(t.process(run_id)).rejects.toThrow()
        expect(await resultsOf(s.user_id)).toEqual([])
    } else {
        await t.process(run_id)
        expect(await resultsOf(s.user_id)).toEqual([{ run_at_id: run_id, status: "failed", error: c.error! }])
        expect(await runOf(run_id)).toMatchObject({ recipient_name: "Ann Lee", body: text })
    }
    expect(t.sends()).toBe(c.sends)
})

test("an image fetch that does not answer leaves the run pending", async () => {
    const { s, run_id } = await due({ image: true })
    space.get = () => new Promise(() => {})
    const t = setup({ mediaTimeoutMs: 20 })
    await expect(t.process(run_id)).rejects.toMatchObject({ code: "media_unavailable", retryable: true })
    expect(t.calls).toEqual([])
    expect(await resultsOf(s.user_id)).toEqual([])
})

test("a blank message that cannot be recorded leaves the run pending", async () => {
    const { s, run_id } = await due()
    await db.updateTable("templates").set({ body: "{{last_name}}" }).where("template_id", "=", s.template_id).execute()
    await db.updateTable("contacts").set({ last_name: "" }).where("contact_id", "=", s.contact_id).execute()
    const restore = await failWrites("sent", s.user_id)
    const t = setup()
    try {
        await expect(t.process(run_id)).rejects.toThrow()
    } finally {
        await restore()
    }
    expect(t.calls).toEqual([])
    expect(await resultsOf(s.user_id)).toEqual([])
})

for (const [what, send, status] of [
    ["a sent message", async () => "WA1", "sent"],
    ["a failed send", fail(new SendError("send_timeout", "no confirmation", false)), "failed"],
] as const)
    test(`a result that cannot be written is retried, never re-sent: ${what}`, async () => {
        const { s, run_id } = await due()
        const restore = await failWrites("sent", s.user_id, "insert")
        const t = setup({ send })
        let done = false
        const processing = t.process(run_id).then(() => (done = true))
        try {
            await Bun.sleep(50)
            expect(done).toBe(false)
            expect(await resultsOf(s.user_id)).toEqual([])
        } finally {
            await restore()
        }
        await processing
        expect(t.sends()).toBe(1)
        expect((await resultsOf(s.user_id)).map((r) => r.status)).toEqual([status])
        expect(logged).toHaveBeenCalled()
    })

test("an empty list of retry waits does not end the retrying", async () => {
    const { s, run_id } = await due()
    const restore = await failWrites("sent", s.user_id, "insert")
    const t = setup({ retryMs: [] })
    const processing = t.process(run_id)
    // Attached now: it must not reject meanwhile.
    processing.catch(() => {})
    try {
        await Bun.sleep(50)
    } finally {
        await restore()
    }
    await processing
    expect(t.sends()).toBe(1)
    expect((await resultsOf(s.user_id)).map((r) => r.status)).toEqual(["sent"])
})

/** Leaves the user exactly one credit. */
async function oneCredit(user_id: number) {
    await db.deleteFrom("credit_packs").where("user_id", "=", user_id).execute()
    await db.insertInto("credit_packs").values({ user_id, credits: 1, source: CreditSource.gift }).execute()
}

test("the send that spends the last credit pauses the schedules", async () => {
    const { s, run_id } = await due()
    const later = await seedRun(s, new Date(Date.now() + 60_000))
    await oneCredit(s.user_id)
    await setup().process(run_id)
    expect((await resultsOf(s.user_id)).map((r) => r.status)).toEqual(["sent"])
    expect(await activeOf(s.schedule_id)).toBe(false)
    expect(await db.selectFrom("run_at").select("run_at_id").where("run_at_id", "=", later).execute()).toEqual([])
})

test("a send with credits to spare pauses nothing", async () => {
    const { s, run_id } = await due()
    await setup().process(run_id)
    expect(await activeOf(s.schedule_id)).toBe(true)
})

test("a pause that fails is reported, not thrown", async () => {
    const { s, run_id } = await due()
    await oneCredit(s.user_id)
    const restore = await failWrites("schedules", s.user_id, "update")
    const t = setup()
    try {
        await t.process(run_id)
    } finally {
        await restore()
    }
    expect(t.sends()).toBe(1)
    expect((await resultsOf(s.user_id)).map((r) => r.status)).toEqual(["sent"])
    expect(logged).toHaveBeenCalled()
})
