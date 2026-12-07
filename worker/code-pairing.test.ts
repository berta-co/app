// Pairing by link code: the worker's two routes over a fake WhatsApp socket and the real database.
import { afterEach, expect, setDefaultTimeout, test } from "bun:test"
import { DisconnectReason } from "@whiskeysockets/baileys"
import { db, fromStored } from "../db"
import { PAIR_ATTEMPTS_PER_HOUR, PAIR_CODES_PER_NUMBER_PER_HOUR } from "../src/limits"
import { makeUser, quietConsole } from "../src/test-util"
import { makeCodePairing } from "./code-pairing"
import { fakeSockets, until, type FakeSocket } from "./fake-pair-socket"
import { makeOpenPairing } from "./pair-socket"
import { PairingSlots } from "./pairing-slots"

setDefaultTimeout(60_000)
quietConsole()

const HOUR = 3600_000
const newPhone = () => `9725${Math.floor(10_000_000 + Math.random() * 89_999_999)}`
const device = async (user_id: number, over: { paired?: boolean; name?: string } = {}) =>
    (await db.insertInto("devices").values({ user_id, name: "phone", ...over }).returning("device_id").executeTakeFirstOrThrow()).device_id

const open: ReturnType<typeof makeCodePairing>[] = []
const stops: (() => Promise<void>)[] = []
afterEach(async () => {
    await Promise.all(stops.splice(0).map((stop) => stop()))
    open.length = 0
})

function using({ code, timeoutMs }: { code?: () => Promise<string>; timeoutMs?: number } = {}) {
    const sockets = fakeSockets(code)
    const slots = new PairingSlots()
    const clock = { now: 1_000_000 }
    let full = 0
    const real = makeOpenPairing({ makeSocket: sockets.makeSocket, afterPaired: () => {}, timeoutMs })
    const pairing = makeCodePairing({
        slots,
        open: (target, events) => {
            const attempt = real(target, events)
            stops.push(attempt.stop)
            return attempt
        },
        now: () => clock.now,
        onFull: () => void full++,
    })
    const answer = async (res: Response) => ({ status: res.status, body: (await res.json()) as any })
    const status = async (device_id: number) => (await answer(await pairing.status({ device_id }))).body
    /** Asks for a code and, if a socket opens, lets it show its first QR. */
    const request = async (user_id: number, device_id: number, phone = newPhone()) => {
        const before = sockets.made.length
        let answered = false
        const response = pairing.start({ user_id, device_id, phone }).then((r) => ((answered = true), answer(r)))
        await until(() => answered || sockets.made.length > before)
        const socket = sockets.made[before] as FakeSocket
        socket?.update({ qr: "q1" })
        return { ...(await response), socket }
    }
    const user = async () => {
        const { user_id } = await makeUser()
        return { user_id, device_id: await device(user_id) }
    }
    return { pairing, sockets, slots, clock, status, request, user, answer, full: () => full }
}

test("answers the code from the first QR, asked once for that phone", async () => {
    const t = using()
    const u = await t.user()
    const phone = newPhone()
    const res = await t.request(u.user_id, u.device_id, phone)
    expect([res.status, res.body]).toEqual([200, { code: "ABCD1234", expires_in: 120 }])
    res.socket.update({ qr: "q2" })
    res.socket.close(DisconnectReason.restartRequired)
    const second = await until(() => t.sockets.made[1])
    second.update({ qr: "q3" })
    await Bun.sleep(20)
    expect([res.socket.asked, second.asked]).toEqual([[phone], []])
})

test("status goes waiting → none once paired, and the place is free again", async () => {
    const t = using()
    const u = await t.user()
    const phone = newPhone()
    expect(await t.status(u.device_id)).toEqual({ status: "none" })
    const res = await t.request(u.user_id, u.device_id, phone)
    expect(await t.status(u.device_id)).toEqual({ status: "waiting" })
    res.socket.auth.creds.me = { id: `${phone}:1@s.whatsapp.net` }
    res.socket.update({ connection: "open" })
    await until(async () => (await t.status(u.device_id)).status === "none")
    expect(t.slots.refusal(u.user_id, t.clock.now)).toBeNull()
})

test("status keeps why it failed, until a new attempt or forget", async () => {
    const t = using({ timeoutMs: 300 })
    const u = await t.user()
    await t.request(u.user_id, u.device_id)
    await until(async () => (await t.status(u.device_id)).status === "failed")
    expect(await t.status(u.device_id)).toEqual({ status: "failed", code: "timeout" })
    await t.request(u.user_id, u.device_id)
    expect(await t.status(u.device_id)).toEqual({ status: "waiting" })
    await until(async () => (await t.status(u.device_id)).status === "failed")
    t.pairing.forget(u.device_id)
    expect(await t.status(u.device_id)).toEqual({ status: "none" })
})

test("a thrown code request or a close before the code is pairing_failed and frees the place", async () => {
    const thrown = using({ code: () => Promise.reject(new Error("no")) })
    const a = await thrown.user()
    const first = await thrown.request(a.user_id, a.device_id)
    expect([first.status, first.body]).toEqual([502, { error: "pairing_failed" }])
    expect(first.socket.ended).toBe(true)
    expect(thrown.slots.refusal(a.user_id, thrown.clock.now)).toBeNull()

    const closed = using()
    const b = await closed.user()
    const response = closed.pairing.start({ ...b, phone: newPhone() })
    const socket = await until(() => closed.sockets.made[0])
    socket.close(DisconnectReason.badSession)
    expect(await closed.answer(await response)).toEqual({ status: 502, body: { error: "pairing_failed" } })
    expect(closed.slots.refusal(b.user_id, closed.clock.now)).toBeNull()
})

test("another user's, a paired and a waitlisted device are refused, opening nothing", async () => {
    const t = using()
    const a = await t.user()
    const b = await t.user()
    const paired = await device(a.user_id, { paired: true, name: "paired" })
    const waiting = (await makeUser({ active: false })).user_id
    const phone = newPhone()
    const ask = async (user_id: number, device_id: number) => t.answer(await t.pairing.start({ user_id, device_id, phone }))
    expect(await ask(a.user_id, b.device_id)).toEqual({ status: 404, body: { error: "not_found" } })
    expect(await ask(a.user_id, paired)).toEqual({ status: 409, body: { error: "already_paired" } })
    expect(await ask(waiting, await device(waiting))).toEqual({ status: 403, body: { error: "waitlist" } })
    expect((await t.answer(await t.pairing.start({ user_id: a.user_id, device_id: a.device_id, phone: "+972" }))).status).toBe(400)
    expect((await t.answer(await t.pairing.status({}))).status).toBe(400)
    expect(t.sockets.made).toEqual([])
})

test("a new request replaces the user's pending one", async () => {
    const t = using()
    const u = await t.user()
    const first = await t.request(u.user_id, u.device_id)
    const second = await t.request(u.user_id, u.device_id)
    expect([second.status, first.socket.ended, second.socket.ended]).toEqual([200, true, false])
    const creds = async () => fromStored<{ advSecretKey: string }>((await db.selectFrom("devices").select("creds").where("device_id", "=", u.device_id).executeTakeFirstOrThrow()).creds!).advSecretKey
    first.socket.ev.emit("creds.update", {})
    first.socket.close(DisconnectReason.loggedOut)
    await Bun.sleep(100)
    expect(await t.status(u.device_id)).toEqual({ status: "waiting" })
    expect(await creds()).toBe(second.socket.auth.creds.advSecretKey)
})

test("requests arriving together leave one live socket", async () => {
    const t = using()
    const u = await t.user()
    const responses = [1, 2, 3].map(() => t.pairing.start({ ...u, phone: newPhone() }))
    await until(() => t.sockets.made.length && t.sockets.made.at(-1))
    await Bun.sleep(200)
    for (const s of t.sockets.made) if (!s.ended) s.update({ qr: "q1" })
    const statuses = (await Promise.all(responses)).map((r) => r.status).sort()
    expect(statuses).toEqual([200, 502, 502])
    expect(t.sockets.made.filter((s) => !s.ended)).toHaveLength(1)
})

test("an open QR pairing makes it busy", async () => {
    const t = using()
    const u = await t.user()
    t.slots.start(u.user_id, t.clock.now)
    const res = await t.request(u.user_id, u.device_id)
    expect([res.status, res.body]).toEqual([429, { error: "busy" }])
})

test("all places taken answers full and raises the alert", async () => {
    const t = using()
    const u = await t.user()
    for (let i = 1; t.slots.start(-i, t.clock.now) === "ok"; i++);
    const res = await t.request(u.user_id, u.device_id)
    expect([res.status, res.body, t.full()]).toEqual([429, { error: "full" }, 1])
})

test("a number gets 3 codes an hour across users; the next is number_limit and keeps the pending code", async () => {
    expect(PAIR_CODES_PER_NUMBER_PER_HOUR).toBe(3)
    const t = using()
    const phone = newPhone()
    const a = await t.user()
    const b = await t.user()
    expect((await t.request(a.user_id, a.device_id, phone)).status).toBe(200)
    expect((await t.request(a.user_id, a.device_id, phone)).status).toBe(200)
    expect((await t.request(b.user_id, b.device_id, phone)).status).toBe(200)
    const pending = await t.request(a.user_id, a.device_id, newPhone())
    const refused = await t.request(a.user_id, a.device_id, phone)
    expect([refused.status, refused.body]).toEqual([429, { error: "number_limit" }])
    expect(pending.socket.ended).toBe(false)
    expect(await t.status(a.device_id)).toEqual({ status: "waiting" })
    t.clock.now += HOUR
    expect((await t.request(a.user_id, a.device_id, phone)).status).toBe(200)
})

test("the user's hourly limit refuses without ending the pending code", async () => {
    const t = using()
    const u = await t.user()
    let last: FakeSocket | undefined
    for (let i = 0; i < PAIR_ATTEMPTS_PER_HOUR; i++) last = (await t.request(u.user_id, u.device_id)).socket
    const refused = await t.request(u.user_id, u.device_id)
    expect([refused.status, refused.body]).toEqual([429, { error: "rate" }])
    expect(last!.ended).toBe(false)
    expect(await t.status(u.device_id)).toEqual({ status: "waiting" })
})
