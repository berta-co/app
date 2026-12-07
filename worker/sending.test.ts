// The worker's sending as a whole: what it loads, that it sends only with the lock, and how it stops.
import { afterEach, beforeEach, expect, setDefaultTimeout, spyOn, test, type Mock } from "bun:test"
import { db } from "../db"
import { resetDiscord, setDiscord } from "../src/discord"
import { seedRun, seedSchedule } from "../src/test-seed"
import { makeSending } from "./sending"

setDefaultTimeout(60_000)
const MIN = 60_000

/** What a failure logs is expected here: kept out of the test output. */
let logged: Mock<typeof console.error>
let info: Mock<typeof console.log>
beforeEach(() => {
    logged = spyOn(console, "error").mockImplementation(() => {})
    info = spyOn(console, "log").mockImplementation(() => {})
})
const made: ReturnType<typeof makeSending>[] = []
afterEach(async () => {
    for (const s of made.splice(0)) await s.stop()
    logged.mockRestore()
    info.mockRestore()
})

const gate = () => {
    let open!: () => void
    const opened = new Promise<void>((r) => (open = r))
    return { open, opened }
}

/** A send lock that the test takes and loses. */
function fakeLeader(held: boolean, calls: string[]) {
    const waiters: (() => void)[] = []
    return {
        held,
        whenHeld() {
            return this.held ? Promise.resolve() : new Promise<void>((r) => waiters.push(r))
        },
        take() {
            this.held = true
            for (const r of waiters.splice(0)) r()
        },
        async release() {
            calls.push("release")
            this.held = false
        },
    }
}

function setup(opts: { held?: boolean; connect?: () => Promise<void>; send?: () => Promise<void>; saveKeys?: () => Promise<void>; drainMs?: number } = {}) {
    const calls: string[] = []
    const leader = fakeLeader(opts.held ?? true, calls)
    const sending = makeSending({
        leader,
        connect: async () => {
            calls.push("connect")
            await opts.connect?.()
        },
        send: async () => {
            calls.push("send")
            await opts.send?.()
            return "WA1"
        },
        saveKeys: async () => {
            calls.push("save")
            await opts.saveKeys?.()
        },
        closeAll: () => void calls.push("close"),
        gapMs: () => 0,
        drainMs: opts.drainMs,
    })
    made.push(sending)
    return { calls, leader, sending, sends: () => calls.filter((c) => c === "send").length }
}

const resultsOf = (user_id: number) => db.selectFrom("sent").select(["run_at_id", "status"]).where("user_id", "=", user_id).execute()
const until = async (done: () => unknown) => {
    for (let i = 0; i < 500 && !(await done()); i++) await Bun.sleep(10)
}

async function due() {
    const s = await seedSchedule()
    const at = new Date()
    const run_id = await seedRun(s, at)
    return { s, run_id, run: { run_id, device_id: s.device_id, at } }
}

test("push counts the runs the queue took", () => {
    const t = setup({ held: false })
    const at = new Date(Date.now() + MIN)
    expect(t.sending.push([{ run_id: 1, device_id: 1, at }, { run_id: 2, device_id: 1, at: new Date(NaN) }])).toBe(1)
    expect(t.sending.size).toBe(1)
})

test("loads the pending runs, and sends them only once it holds the lock", async () => {
    const { s, run_id } = await due()
    const t = setup({ held: false })
    await t.sending.load({ userId: s.user_id })
    expect(t.sending.size).toBe(1)
    await Bun.sleep(100)
    expect(t.calls).toEqual([])

    t.leader.take()
    await until(async () => (await resultsOf(s.user_id)).length)
    expect(await resultsOf(s.user_id)).toEqual([{ run_at_id: run_id, status: "sent" }])
    expect(t.sends()).toBe(1)
})

test("a run pushed again after its result is not sent again", async () => {
    const { s, run } = await due()
    const t = setup()
    t.sending.push([run])
    await until(() => !t.sending.size)
    t.sending.push([run])
    await until(() => !t.sending.size)
    expect(t.sends()).toBe(1)
    expect(await resultsOf(s.user_id)).toHaveLength(1)
})

test("a load that fails is logged, not thrown", async () => {
    const t = setup()
    // A query the database refuses.
    await expect(t.sending.load({ userId: "x" as unknown as number })).resolves.toBeUndefined()
    expect(logged).toHaveBeenCalled()
})

test("after a pairing, that device's schedules are planned and queued", async () => {
    const soon = new Date(Date.now() + 10 * MIN)
    const s = await seedSchedule({ dtstart: soon })
    await seedSchedule({ user_id: s.user_id, dtstart: soon }) // another device of the same user
    const t = setup()
    await t.sending.paired(s.device_id)
    expect(t.sending.size).toBe(1)
    expect(await db.selectFrom("run_at").select("schedule_id").where("user_id", "=", s.user_id).execute()).toEqual([{ schedule_id: s.schedule_id }])
})

test("a lock lost while connecting: nothing is sent and the run stays pending", async () => {
    const { s, run } = await due()
    const connected = gate()
    const t = setup({ connect: () => connected.opened })
    t.sending.push([run])
    await until(() => t.calls.includes("connect"))
    t.leader.held = false
    connected.open()
    await until(() => !t.sending.size)
    expect(t.sends()).toBe(0)
    expect(await resultsOf(s.user_id)).toEqual([])
})

test("stop finishes the send in progress, then saves the keys, closes and releases the lock", async () => {
    const first = await due()
    const second = await due()
    const answered = gate()
    const t = setup({ send: () => answered.opened })
    t.sending.push([first.run])
    await until(() => t.sends())

    const stopping = t.sending.stop()
    // No new send once stopping.
    expect(t.sending.push([second.run])).toBe(0)
    await Bun.sleep(50)
    expect(t.calls).toEqual(["connect", "send"])
    answered.open()

    expect(await stopping).toBe(0)
    expect(await resultsOf(first.s.user_id)).toEqual([{ run_at_id: first.run_id, status: "sent" }])
    expect(await resultsOf(second.s.user_id)).toEqual([])
    // Saved before closing, and again for what closing wrote.
    expect(t.calls).toEqual(["connect", "send", "save", "close", "save", "release"])
})

test("a run still connecting when the drain gives up is never sent", async () => {
    const { s, run } = await due()
    const connected = gate()
    const saved = gate()
    // The keys take a while to save: the lock is still held when the connection comes up.
    const t = setup({ connect: () => connected.opened, saveKeys: () => saved.opened, drainMs: 20 })
    t.sending.push([run])
    await until(() => t.calls.includes("connect"))

    const stopping = t.sending.stop()
    await until(() => t.calls.includes("save"))
    expect(t.leader.held).toBe(true)
    connected.open()
    await until(() => !t.sending.size)
    saved.open()

    expect(await stopping).toBe(1)
    expect(t.sends()).toBe(0)
    expect(await resultsOf(s.user_id)).toEqual([])
})

test("keys that cannot be saved do not keep the lock", async () => {
    const t = setup({ saveKeys: async () => { throw new Error("db down") } })
    expect(await t.sending.stop()).toBe(0)
    expect(t.calls).toEqual(["save", "close", "save", "release"])
})

/** Runs `work` and returns the alerts it sent to Discord. */
async function alerted(work: () => Promise<void>) {
    const alerts: string[] = []
    const saved = process.env.DISCORD_WEBHOOK_URL
    process.env.DISCORD_WEBHOOK_URL = "https://discord.test/api/webhooks/1/abc"
    setDiscord((async (_url: string, init: RequestInit) => {
        alerts.push(JSON.parse(String(init.body)).content)
        return new Response(null, { status: 204 })
    }) as unknown as typeof fetch)
    resetDiscord()
    try {
        await work()
    } finally {
        setDiscord(null)
        if (saved === undefined) delete process.env.DISCORD_WEBHOOK_URL
        else process.env.DISCORD_WEBHOOK_URL = saved
    }
    return alerts
}

test("a run dropped because this worker may no longer send is only logged", async () => {
    const { s, run } = await due()
    // The lock is lost while the device connects.
    const t: ReturnType<typeof setup> = setup({ connect: async () => void (t.leader.held = false) })
    const alerts = await alerted(async () => {
        t.sending.push([run])
        await until(() => !t.sending.size)
    })
    expect(t.sends()).toBe(0)
    expect(await resultsOf(s.user_id)).toEqual([])
    expect(alerts).toEqual([])
    expect(logged).not.toHaveBeenCalled()
    expect(info.mock.calls.flat().join(" ")).toContain(`run ${run.run_id}`)
})

test("any other error of a run is reported", async () => {
    const { run } = await due()
    const t = setup({ connect: async () => { throw new Error("connect broke") } })
    const alerts = await alerted(async () => {
        t.sending.push([run])
        await until(() => !t.sending.size)
    })
    expect(alerts).toHaveLength(1)
    expect(alerts[0]).toContain("connect broke")
    expect(logged).toHaveBeenCalled()
})
