// The session pool against a fake socket (what real WhatsApp does is only seen in production).
import { expect, test } from "bun:test"
import { EventEmitter } from "node:events"
import { proto } from "@whiskeysockets/baileys"
import { seedSchedule } from "../src/test-seed"
import { MAX_SESSIONS } from "../src/limits"
import { createSessions } from "./sessions"
import { loadSent, saveSent } from "./sent-messages"

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

function setup(opts: { ack?: "ok" | "error" | "early" | "none"; connectTimeoutMs?: number; loadDevice?: () => Promise<never> } = {}) {
    const socks: ReturnType<typeof fake>[] = []
    const saved: [number, string][] = []
    let n = 0
    function fake(getMessage: (key: { id?: string | null }) => Promise<unknown>) {
        const ws = new EventEmitter()
        let handler: (u: unknown) => void = () => {}
        const s = {
            ws, ended: false, getMessage,
            ev: { on: (name: string, f: (u: unknown) => void) => { if (name === "connection.update") handler = f } },
            emit: (u: unknown) => handler(u),
            end: () => { s.ended = true },
            sendMessage: async () => {
                const id = `m${++n}`
                const ack = () => ws.emit("CB:ack,class:message", { tag: "ack", attrs: { id, class: "message", ...(opts.ack === "error" ? { error: "463" } : {}) } })
                if (opts.ack === "early") ack()
                else if (opts.ack !== "none") setTimeout(ack, 5)
                return { key: { id }, message: { extendedTextMessage: { text: "hi" } } }
            },
        }
        return s
    }
    const sessions = createSessions({
        makeSocket: (_auth, getMessage) => {
            const s = fake(getMessage)
            socks.push(s)
            return s as never
        },
        loadDevice: opts.loadDevice ?? (async () => (await sleep(10), { state: { creds: {}, keys: {} }, saveCreds: async () => {} } as never)),
        saveSent: async (device_id, id) => void saved.push([device_id, id]),
        loadSent: async (device_id, id) => ({ conversation: `${device_id}:${id}` }),
        connectTimeoutMs: opts.connectTimeoutMs ?? 60,
        sendTimeoutMs: 60,
    })
    /** Opens each socket as it appears. */
    const open = async () => (await sleep(25), socks.forEach((s) => s.emit({ connection: "open" })))
    const send = () => sessions.sendText(1, "972500000000", "hi")
    return { sessions, socks, saved, open, send }
}

test("a send succeeds once WhatsApp acknowledges it", async () => {
    for (const ack of ["ok", "early"] as const) {
        const t = setup({ ack })
        const p = t.send()
        await t.open()
        expect(await p).toBe("m1")
    }
})

test("a message WhatsApp rejects is not sent, and not retried", async () => {
    const t = setup({ ack: "error" })
    const p = t.send().catch((e) => e)
    await t.open()
    expect(await p).toMatchObject({ code: "rejected", retryable: false })
})

test("no acknowledgement in time is an unconfirmed send", async () => {
    const t = setup({ ack: "none" })
    const p = t.send().catch((e) => e)
    await t.open()
    expect(await p).toMatchObject({ code: "send_timeout", retryable: false })
})

test("a connection that closes before the acknowledgement is an unconfirmed send, at once", async () => {
    const t = setup({ ack: "none" })
    const p = t.send().catch((e) => e)
    await t.open()
    await sleep(5)
    const at = Date.now()
    t.socks[0]!.emit({ connection: "close" })
    expect(await p).toMatchObject({ code: "send_timeout", retryable: false })
    expect(Date.now() - at).toBeLessThan(30)
})

test("a connection that does not open in time is ended, and the next send opens a new one", async () => {
    const t = setup()
    expect(await t.send().catch((e) => e)).toMatchObject({ code: "session_unavailable" })
    expect(t.socks[0]!.ended).toBe(true)
    t.socks[0]!.emit({ connection: "open" }) // too late
    const p = t.send()
    await t.open()
    expect(await p).toBe("m1")
    expect(t.socks).toHaveLength(2)
})

test("two sends to a device with no connection share one", async () => {
    const t = setup()
    const p = Promise.all([t.send(), t.send()])
    await t.open()
    await p
    expect(t.socks).toHaveLength(1)
})

test("sent messages are kept, and the socket gets them back for a resend request", async () => {
    const t = setup()
    const p = t.send()
    await t.open()
    await p
    expect(t.saved).toEqual([[1, "m1"]])
    expect(await t.socks[0]!.getMessage({ id: "m1" })).toEqual({ conversation: "1:m1" })
    expect(await t.socks[0]!.getMessage({})).toBeUndefined()
})

test("a kept message survives the process, per device, for a limited time", async () => {
    const { device_id } = await seedSchedule()
    const other = await seedSchedule()
    const message: proto.IMessage = { extendedTextMessage: { text: "Happy birthday 🎂" } }
    await saveSent(device_id, "A", message)
    expect((await loadSent(device_id, "A"))?.extendedTextMessage?.text).toBe("Happy birthday 🎂")
    expect(await loadSent(other.device_id, "A")).toBeUndefined()
    await saveSent(device_id, "B", message, new Date(Date.now() + 8 * 24 * 3600_000))
    expect(await loadSent(device_id, "A")).toBeUndefined()
})

test("connect resolves once the socket is open, and the send uses that socket", async () => {
    const t = setup()
    let connected = false
    const p = t.sessions.connect(1).then(() => (connected = true))
    await sleep(25)
    expect(connected).toBe(false)
    await t.open()
    await p
    expect(await t.send()).toBe("m1")
    expect(t.socks).toHaveLength(1)
})

test("a connect that does not open in time fails, and may be tried again", async () => {
    const t = setup()
    expect(await t.sessions.connect(1).catch((e) => e)).toMatchObject({ code: "session_unavailable", retryable: true })
})

test("a connect whose credentials never load fails in time, and the next one tries again", async () => {
    let loads = 0
    const t = setup({ loadDevice: () => (loads++, new Promise<never>(() => {})) })
    for (const attempt of [t.sessions.connect(1), t.sessions.connect(1)]) expect(await attempt.catch((e) => e)).toMatchObject({ code: "session_unavailable", retryable: true })
    expect(await t.send().catch((e) => e)).toMatchObject({ code: "session_unavailable", retryable: true })
    expect(loads).toBe(2)
})

test("a connecting session is not evicted", async () => {
    const t = setup({ connectTimeoutMs: 5000 })
    const all = Array.from({ length: MAX_SESSIONS }, (_, i) => t.sessions.connect(i + 1))
    await sleep(40)
    expect(t.socks).toHaveLength(MAX_SESSIONS)
    // Every place is taken by a connection being set up: there is none to close.
    expect(await t.sessions.connect(1000).catch((e) => e)).toMatchObject({ code: "busy", retryable: true })
    expect(t.socks.filter((s) => s.ended)).toEqual([])
    // One that has opened and has nothing to send gives up its place, the others keep theirs.
    t.socks[7]!.emit({ connection: "open" })
    await all[7]
    const next = t.sessions.connect(1000)
    await sleep(40)
    expect(t.socks.flatMap((s, i) => (s.ended ? [i] : []))).toEqual([7])
    t.socks.forEach((s) => s.emit({ connection: "open" }))
    await Promise.all([...all, next])
    t.sessions.closeAll()
})
