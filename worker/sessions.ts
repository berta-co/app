// Live Baileys sockets, one per device, lazily created and LRU-evicted (docs/worker.md "Session pool").
// Tested against a fake socket (sessions.test.ts); what real WhatsApp does is only seen in production.
import makeWASocket, { Browsers, DisconnectReason, jidNormalizedUser, makeCacheableSignalKeyStore, type AuthenticationState, type proto, type GroupMetadata, type WASocket } from "@whiskeysockets/baileys"
import { markDeviceLoggedOut } from "../src/device-alerts"
import { reportError } from "../src/discord"
import { toJpeg } from "../src/media"
import { loadDevice } from "./authstate"
import type { WaGroup } from "./groups"
import { SendError } from "./process-run"
import { loadSent, saveSent } from "./sent-messages"
import { withTimeout } from "./timeout"
import { waVersion } from "./wa-version"
import { CONNECT_TIMEOUT_MS, MAX_SESSIONS, SEND_TIMEOUT_MS } from "../src/limits"

/** WhatsApp's answer to a message: accepted, rejected with its error code, or the connection closed without one. */
type Answer = { error?: string } | "closed"

type Entry = {
    sock: WASocket
    ready: Promise<void>
    lastUsed: number
    /** Until the socket opens (or fails to): not to be evicted meanwhile, like one with a send in flight. */
    connecting: boolean
    inflight: number
    /** Sends waiting for their answer, by message id. */
    waiting: Map<string, (a: Answer) => void>
    /** Answers that came before anyone waited for them. */
    answers: Map<string, Answer>
    closed: boolean
}

type GetMessage = (key: { id?: string | null }) => Promise<proto.IMessage | undefined>

const makeSocket = (auth: AuthenticationState, getMessage: GetMessage): WASocket =>
    makeWASocket({ ...waVersion.options(), auth: { creds: auth.creds, keys: makeCacheableSignalKeyStore(auth.keys) }, browser: Browsers.macOS("Chrome"), syncFullHistory: false, markOnlineOnConnect: false, getMessage })

const defaults = { makeSocket, loadDevice, saveSent, loadSent, connectTimeoutMs: CONNECT_TIMEOUT_MS as number, sendTimeoutMs: SEND_TIMEOUT_MS as number }

const statusCode = (err: unknown): number | undefined => (err as { output?: { statusCode?: number } } | undefined)?.output?.statusCode

const notInTime = () => new SendError("session_unavailable", "could not connect in time", true)

// A timeout is ambiguous (it may have been delivered), so it is not retryable.
const unconfirmed = () => new SendError("send_timeout", "no confirmation from WhatsApp", false)

function answered(entry: Entry, id: string): Promise<Answer> {
    const early = entry.answers.get(id)
    entry.answers.delete(id)
    if (early) return Promise.resolve(early)
    if (entry.closed) return Promise.resolve("closed")
    return new Promise((resolve) => entry.waiting.set(id, resolve))
}

/**
 * The groups a number can be offered, by name: communities are only containers, so they are left out. `me` holds the
 * number's own ids (phone and LID, either of which a group may list it by).
 */
export function groupsOf(groups: GroupMetadata[], me: (string | undefined)[]): WaGroup[] {
    const own = new Set(me.filter((id) => id !== undefined).map((id) => jidNormalizedUser(id)))
    const isMe = (ids: (string | undefined)[]) => ids.some((id) => id !== undefined && own.has(jidNormalizedUser(id)))
    return groups
        .filter((g) => !g.isCommunity)
        .map((g) => ({ wa_id: g.id, name: g.subject, can_send: !g.announce || g.participants.some((p) => !!p.admin && isMe([p.id, p.lid, p.phoneNumber])) }))
        .sort((a, b) => a.name.localeCompare(b.name))
}

export function createSessions(overrides: Partial<typeof defaults> = {}) {
    const deps = { ...defaults, ...overrides }
    const pool = new Map<number, Entry>()
    /** Connections being set up, so that sends arriving together share one socket. */
    const opening = new Map<number, Promise<Entry>>()

    function evictOne() {
        let victim: [number, Entry] | undefined
        for (const e of pool) if (!e[1].connecting && e[1].inflight === 0 && (!victim || e[1].lastUsed < victim[1].lastUsed)) victim = e
        if (!victim) throw new SendError("busy", "all sessions are connecting or sending", true)
        pool.delete(victim[0])
        victim[1].sock.end(undefined) // a clean local close, not logout: the device stays paired
    }

    async function create(device_id: number): Promise<Entry> {
        // Bounded too: a query that never answered would block every later send of the device.
        const auth = await withTimeout(deps.loadDevice(device_id), deps.connectTimeoutMs, notInTime)
        if (!auth) throw new SendError("device_unpaired", "device has no credentials", false)
        if (pool.size >= MAX_SESSIONS) evictOne()

        const sock = deps.makeSocket(auth.state, async (key) => (key.id ? await deps.loadSent(device_id, key.id) : undefined))
        sock.ev.on("creds.update", () => void auth.saveCreds().catch(console.error))

        let opened!: () => void
        let failed!: (e: Error) => void
        const connected = new Promise<void>((res, rej) => ((opened = res), (failed = rej)))
        const ready = withTimeout(connected, deps.connectTimeoutMs, notInTime)
        const entry: Entry = { sock, lastUsed: Date.now(), connecting: true, inflight: 0, ready, waiting: new Map(), answers: new Map(), closed: false }
        pool.set(device_id, entry)
        const forget = () => {
            if (pool.get(device_id) === entry) pool.delete(device_id)
        }
        // Handled by the callers that await it too. A socket that failed to open is never used again, also if it opens later.
        ready.then(
            () => {
                entry.connecting = false
                entry.lastUsed = Date.now()
            },
            () => {
                forget()
                sock.end(undefined)
            },
        )

        // The server's answer to each message sent. `sendMessage` resolves once the message is written to the socket.
        sock.ws.on("CB:ack,class:message", ({ attrs }: { attrs: { id: string; error?: string } }) => {
            const answer: Answer = { error: attrs.error }
            const waiter = entry.waiting.get(attrs.id)
            if (waiter) {
                entry.waiting.delete(attrs.id)
                waiter(answer)
            } else if (entry.inflight > 0) entry.answers.set(attrs.id, answer)
        })

        sock.ev.on("connection.update", ({ connection, lastDisconnect }) => {
            if (connection === "open") return opened()
            if (connection !== "close") return
            forget() // idle drops are recreated lazily on the next send
            entry.closed = true
            for (const waiter of entry.waiting.values()) waiter("closed")
            entry.waiting.clear()
            const code = statusCode(lastDisconnect?.error)
            if (code === DisconnectReason.loggedOut) {
                void markDeviceLoggedOut(device_id)
                failed(new SendError("device_unpaired", "WhatsApp logged this device out", false))
            } else failed(new SendError("session_unavailable", `connection closed (${code ?? "unknown"})`, true))
        })
        return entry
    }

    function session(device_id: number): Entry | Promise<Entry> {
        const live = pool.get(device_id)
        if (live) return live
        let p = opening.get(device_id)
        if (!p) {
            p = create(device_id).finally(() => opening.delete(device_id))
            opening.set(device_id, p)
        }
        return p
    }

    /** Resolves once the device's connection is open. Takes at most twice the connect timeout (the keys, then the socket). */
    async function connect(device_id: number): Promise<void> {
        const entry = await session(device_id)
        await entry.ready
    }

    /** Sends to a phone number or a group id (…@g.us) a text message (or, with `image`, the stored AVIF as a JPEG captioned by `text`) from a device and returns WhatsApp's message id, once WhatsApp has accepted it. */
    async function sendText(device_id: number, to: string, text: string, image?: Uint8Array): Promise<string> {
        // WhatsApp does not display AVIF, so the image goes out as a JPEG.
        const converted = image && toJpeg(image).catch(() => { throw new SendError("media_invalid", "image could not be converted", false) })
        const jpeg = converted && (await withTimeout(converted, deps.sendTimeoutMs, () => new SendError("media_unavailable", "the image was not converted in time", true)))
        const entry = await session(device_id)
        await entry.ready
        entry.inflight++
        entry.lastUsed = Date.now()
        let id: string | undefined
        try {
            const send = async () => {
                const sent = await entry.sock.sendMessage(to.includes("@") ? to : `${to}@s.whatsapp.net`, jpeg ? { image: Buffer.from(jpeg), caption: text, mimetype: "image/jpeg" } : { text })
                id = sent?.key.id ?? undefined
                if (!id) throw new SendError("internal", "WhatsApp returned no message id", false)
                if (sent?.message) void deps.saveSent(device_id, id, sent.message).catch((e) => (console.error("worker: keeping a sent message failed:", e), reportError("worker keeping a sent message", e)))
                const answer = await answered(entry, id)
                if (answer === "closed") throw unconfirmed()
                if (answer.error) throw new SendError("rejected", `WhatsApp refused the message (${answer.error})`, false)
                return id
            }
            return await withTimeout(send(), deps.sendTimeoutMs, unconfirmed)
        } finally {
            if (id) entry.waiting.delete(id)
            entry.inflight--
            if (entry.inflight === 0) entry.answers.clear()
            entry.lastUsed = Date.now()
        }
    }

    /** Runs one query on the device's connection, which is not evicted meanwhile. */
    async function query<T>(device_id: number, ask: (sock: WASocket) => Promise<T>): Promise<T> {
        const entry = await session(device_id)
        await entry.ready
        entry.inflight++
        entry.lastUsed = Date.now()
        try {
            return await withTimeout(ask(entry.sock), deps.sendTimeoutMs, () => new SendError("session_unavailable", "WhatsApp did not answer in time", true))
        } finally {
            entry.inflight--
            if (entry.inflight === 0) entry.answers.clear()
            entry.lastUsed = Date.now()
        }
    }

    /** All the groups the device's number is in. */
    const listGroups = (device_id: number) => query(device_id, async (sock) => groupsOf(Object.values(await sock.groupFetchAllParticipating()), [sock.user?.id, sock.user?.lid]))

    /** A temporary URL of a group's small picture; null when it has none (WhatsApp answers with an error). */
    const groupIcon = (device_id: number, wa_id: string) => query(device_id, async (sock) => (await sock.profilePictureUrl(wa_id, "preview").catch(() => undefined)) ?? null)

    function closeAll() {
        for (const { sock } of pool.values()) sock.end(undefined)
        pool.clear()
    }

    return { connect, sendText, listGroups, groupIcon, closeAll }
}

export const { connect, sendText, listGroups, groupIcon, closeAll } = createSessions()
