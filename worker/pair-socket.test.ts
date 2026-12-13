// The pairing flow itself, over a fake WhatsApp socket and the real database.
import { expect, setDefaultTimeout, test } from "bun:test"
import { DisconnectReason } from "@whiskeysockets/baileys"
import { db } from "../db"
import { PAIR_RECONNECTS, REFERRAL_CREDITS } from "../src/limits"
import { setPushSpy } from "../src/push"
import { getBalance } from "../src/quota"
import { recordReferral, referralToken } from "../src/referrals"
import { makeUser, quietConsole, spendCredits } from "../src/test-util"
import { fakeSockets, until } from "./fake-pair-socket"
import { makeOpenPairing, type PairError } from "./pair-socket"

setDefaultTimeout(60_000)
quietConsole()

const device = async (user_id: number, over: { paired?: boolean; phone_number?: string; name?: string } = {}) =>
    (await db.insertInto("devices").values({ user_id, name: "phone", ...over }).returning("device_id").executeTakeFirstOrThrow()).device_id
const row = (device_id: number) => db.selectFrom("devices").select(["paired", "phone_number", "paired_at", "creds"]).where("device_id", "=", device_id).executeTakeFirstOrThrow()
const newPhone = () => `9725${Math.floor(10_000_000 + Math.random() * 89_999_999)}`

async function started(timeoutMs?: number, user?: number) {
    const user_id = user ?? (await makeUser()).user_id
    const device_id = await device(user_id)
    const sockets = fakeSockets()
    const seen = { qrs: [] as string[], paired: [] as string[], failed: [] as PairError[], planned: [] as number[] }
    const open = makeOpenPairing({ makeSocket: sockets.makeSocket, afterPaired: (id) => void seen.planned.push(id), timeoutMs })
    const pairing = open({ user_id, device_id }, { onQr: (qr) => void seen.qrs.push(qr), onPaired: (p) => void seen.paired.push(p), onFailed: (c) => void seen.failed.push(c) })
    const socket = await until(() => sockets.made[0])
    return { user_id, device_id, sockets, socket, seen, pairing }
}

test("a QR is forwarded; open saves the device, plans it and reports the phone", async () => {
    const t = await started()
    t.socket.update({ qr: "q1" })
    expect(t.seen.qrs).toEqual(["q1"])
    const phone = newPhone()
    t.socket.auth.creds.me = { id: `${phone}:1@s.whatsapp.net` }
    t.socket.update({ connection: "open" })
    await until(() => t.seen.paired.length)
    expect(t.seen.paired).toEqual([phone])
    expect(await row(t.device_id)).toMatchObject({ paired: true, phone_number: phone, paired_at: expect.any(Date) })
    expect(t.seen.planned).toEqual([t.device_id])
    expect(t.socket.ended).toBe(true)
    expect(t.seen.failed).toEqual([])
})

test("a pairing tells the dashboard's devices and onboarding stores", async () => {
    const pushes: [number, unknown][] = []
    setPushSpy((user_id, stores) => void pushes.push([user_id, stores]))
    try {
        const t = await started()
        t.socket.auth.creds.me = { id: `${newPhone()}:1@s.whatsapp.net` }
        t.socket.update({ connection: "open" })
        await until(() => t.seen.paired.length)
        expect(pushes).toContainEqual([t.user_id, ["devices", "onboarding"]])
    } finally {
        setPushSpy(null)
    }
})

test("pairing a referred friend's device gives the referrer their credits, once", async () => {
    const referrer = await makeUser()
    await spendCredits(referrer.user_id, 1)
    const friend = await makeUser()
    await recordReferral(friend.user_id, referralToken(referrer.user_id))
    const before = await getBalance(referrer.user_id)
    const t = await started(undefined, friend.user_id)
    t.socket.auth.creds.me = { id: `${newPhone()}:1@s.whatsapp.net` }
    t.socket.update({ connection: "open" })
    await until(() => t.seen.paired.length)
    await until(async () => (await getBalance(referrer.user_id)) > before)
    expect(await getBalance(referrer.user_id)).toBe(before + REFERRAL_CREDITS)
})

test("restartRequired opens a second socket on the same auth", async () => {
    const t = await started()
    t.socket.close(DisconnectReason.restartRequired)
    const second = await until(() => t.sockets.made[1])
    expect(second.auth).toBe(t.socket.auth)
    expect(t.seen.failed).toEqual([])
    await t.pairing.stop()
})

test.each([
    [DisconnectReason.loggedOut, "logged_out"],
    [DisconnectReason.timedOut, "timeout"],
    [DisconnectReason.badSession, "internal"],
] as const)("a close with %i fails as %s", async (status, code) => {
    const t = await started()
    t.socket.close(status)
    await until(() => t.seen.failed.length)
    expect(t.seen.failed).toEqual([code])
    expect(t.socket.ended).toBe(true)
})

test("a number already on another device of the user fails as duplicate", async () => {
    const user_id = (await makeUser()).user_id
    const phone = newPhone()
    await device(user_id, { paired: true, phone_number: phone, name: "other" })
    const t = await started(undefined, user_id)
    t.socket.auth.creds.me = { id: `${phone}@s.whatsapp.net` }
    t.socket.update({ connection: "open" })
    await until(() => t.seen.failed.length)
    expect(t.seen.failed).toEqual(["duplicate"])
    expect((await row(t.device_id)).paired).toBe(false)
    expect(t.seen.paired).toEqual([])
})

test("the timeout fails the attempt", async () => {
    const t = await started(200)
    await until(() => t.seen.failed.length)
    expect(t.seen.failed).toEqual(["timeout"])
    expect(t.socket.ended).toBe(true)
})

test("stop ends the socket and silences later events", async () => {
    const t = await started()
    const before = await row(t.device_id)
    const stopped = t.pairing.stop()
    expect(t.socket.ended).toBe(true)
    await stopped
    t.socket.auth.creds.me = { id: `${newPhone()}@s.whatsapp.net` }
    t.socket.ev.emit("creds.update", {})
    t.socket.update({ connection: "open" })
    await Bun.sleep(100)
    expect(t.seen).toEqual({ qrs: [], paired: [], failed: [], planned: [] })
    expect(await row(t.device_id)).toEqual(before)
    await t.pairing.stop()
})

test("a link made just before the timeout gets time to reconnect and save", async () => {
    const t = await started(600)
    await Bun.sleep(400)
    t.socket.close(DisconnectReason.restartRequired)
    const second = await until(() => t.sockets.made[1])
    await Bun.sleep(400) // past the first deadline
    expect(t.seen.failed).toEqual([])
    const phone = newPhone()
    second.auth.creds.me = { id: `${phone}@s.whatsapp.net` }
    second.update({ connection: "open" })
    await until(() => t.seen.paired.length)
    expect(t.seen.paired).toEqual([phone])
})

test("a reconnect that never opens still times out", async () => {
    const t = await started(200)
    t.socket.close(DisconnectReason.restartRequired)
    await until(() => t.seen.failed.length)
    expect(t.seen.failed).toEqual(["timeout"])
})

// Seen on real WhatsApp: the phone accepts a link code, then the socket just closes, with no restartRequired.
test("a close after the phone linked reconnects, whatever the close says, and saves the device", async () => {
    const t = await started()
    t.socket.update({ isNewLogin: true })
    t.socket.close(DisconnectReason.connectionClosed)
    const second = await until(() => t.sockets.made[1])
    expect(second.auth).toBe(t.socket.auth)
    const phone = newPhone()
    second.auth.creds.me = { id: `${phone}:1@s.whatsapp.net` }
    second.update({ connection: "open" })
    await until(() => t.seen.paired.length)
    expect([t.seen.paired, t.seen.failed]).toEqual([[phone], []])
})

test("a link WhatsApp removed is not reconnected", async () => {
    const t = await started()
    t.socket.update({ isNewLogin: true })
    t.socket.close(DisconnectReason.loggedOut)
    await until(() => t.seen.failed.length)
    expect([t.seen.failed, t.sockets.made.length]).toEqual([["logged_out"], 1])
})

test("a linked phone is reconnected only so many times", async () => {
    expect(PAIR_RECONNECTS).toBe(3)
    const t = await started()
    t.socket.update({ isNewLogin: true })
    for (let i = 0; i < PAIR_RECONNECTS; i++) {
        t.sockets.made[i]!.close(DisconnectReason.connectionClosed)
        await until(() => t.sockets.made[i + 1])
    }
    t.sockets.made.at(-1)!.close(DisconnectReason.connectionClosed)
    await until(() => t.seen.failed.length)
    expect([t.seen.failed, t.sockets.made.length]).toEqual([["internal"], PAIR_RECONNECTS + 1])
})
