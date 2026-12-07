import type { ServerWebSocket } from "bun"
import { config } from "../config"
import { connectDatabase, db, setStatementTimeout } from "../db"
import { parseSession, SESSION_COOKIE } from "../src/session"
import { flushAuthWrites } from "./authstate"
import { makeBaileysPairSocket, makeOpenPairing, type PairError } from "./pair-socket"
import { Leadership } from "./leader"
import { makeSending } from "./sending"
import { makeTestSend } from "./test-send"
import { pairingDevice } from "../src/waitlist"
import { PairingSlots } from "./pairing-slots"
import { makeCodePairing } from "./code-pairing"
import { parseEnqueue } from "./enqueue"
import { closeAll, connect, groupIcon, listGroups, sendText } from "./sessions"
import { makeGroups } from "./groups"
import { waVersion } from "./wa-version"
import { makeVerifier } from "../src/worker-auth"
import { isSameOriginRequest, SITE_ORIGIN } from "../src/origin"
import { notifyDiscord, reportError } from "../src/discord"
import { MAX_PAIRINGS, PAIR_REQUEST_MAX_BYTES, WA_VERSION_REFRESH_MS, WORKER_MAX_BODY, WORKER_STATEMENT_TIMEOUT_MS } from "../src/limits"

// ---------------------------------------------------------------------------
// Config
// ---------------------------------------------------------------------------

const { wsPort, apiPort } = config.wa

// Before the first query. The send lock has a connection of its own, which this does not reach (worker/leader.ts).
setStatementTimeout(WORKER_STATEMENT_TIMEOUT_MS)

// Before the first socket.
await waVersion.refresh()
setInterval(() => void waVersion.refresh(), WA_VERSION_REFRESH_MS)

// ---------------------------------------------------------------------------
// Pairing
// ---------------------------------------------------------------------------

type PairMessage =
    | { type: "qr"; qr: string }
    | { type: "paired"; device_id: number; phone_number: string }
    | { type: "error"; code: PairError | "limit" }

type WSData = { user_id: number; device_id: number; stop?: () => void }

const pairing = new PairingSlots()
const openPairing = makeOpenPairing({ makeSocket: makeBaileysPairSocket, afterPaired: (device_id) => void sending.paired(device_id) })

const alertFull = (user_id: number) => notifyDiscord("error", `all ${MAX_PAIRINGS} pairing places are taken; refused user #${user_id}`, "pairing-full")
const codePairing = makeCodePairing({ slots: pairing, open: openPairing, onFull: () => notifyDiscord("error", `all ${MAX_PAIRINGS} pairing places are taken; refused a link code`, "pairing-full") })

const startPairing = (ws: ServerWebSocket<WSData>) => {
    const { user_id, device_id } = ws.data
    const send = (m: PairMessage) => ws.send(JSON.stringify(m))
    let done = false
    // Once per attempt: releasing the place twice could free a newer attempt's.
    const finish = (last?: PairMessage) => {
        if (done) return
        done = true
        pairing.end(user_id)
        void attempt.stop()
        if (last) send(last)
        ws.close()
    }
    const attempt = openPairing({ user_id, device_id }, {
        onQr: (qr) => send({ type: "qr", qr }),
        onPaired: (phone_number) => finish({ type: "paired", device_id, phone_number }),
        onFailed: (code) => finish({ type: "error", code }),
    })
    ws.data.stop = () => finish()
}

// ---------------------------------------------------------------------------
// Public server: pairing WebSocket
// ---------------------------------------------------------------------------

Bun.serve<WSData>({
    port: wsPort,
    // Public, and only used to open the pairing WebSocket: no request has a body to speak of.
    maxRequestBodySize: PAIR_REQUEST_MAX_BYTES,
    async fetch(req, server) {
        const url = new URL(req.url)
        // The platform's health checks (app.yml); not routed publicly, where /healthz is the web app's.
        if (url.pathname === "/healthz") return new Response("ok")
        if (url.pathname !== "/wa/pair") return new Response("not found", { status: 404 })
        // Browsers always send Origin on WebSocket handshakes: refuse pages from other sites (cross-site WebSocket hijacking).
        const sameOrigin = isSameOriginRequest(req.headers, process.env.NODE_ENV === "production" ? SITE_ORIGIN : url.origin)
        if (!sameOrigin) return new Response("forbidden origin", { status: 403 })
        // Same-origin handshake carries the signed session cookie (the same one the web app issues).
        const cookie = new Bun.CookieMap(req.headers.get("cookie") ?? "").get(SESSION_COOKIE)
        let user_id: number
        try {
            ({ user_id } = parseSession(cookie))
        } catch {
            return new Response("unauthorized", { status: 401 })
        }

        // The device must belong to this user and not be paired yet (pairing wipes its creds).
        const device_id = Number(url.searchParams.get("device_id"))
        if (!Number.isSafeInteger(device_id)) return new Response("bad device_id", { status: 400 })
        const device = await pairingDevice(user_id, device_id)
        if (device === "waitlist") return new Response("waitlist", { status: 403 })
        if (!device) return new Response("device not found", { status: 404 })
        if (device.paired) return new Response("device already paired", { status: 409 })

        // Takes the place before the upgrade, so concurrent requests can't race past the limits.
        const start = pairing.start(user_id)
        if (start === "full") alertFull(user_id)
        if (start !== "ok") return new Response("too many pairings", { status: 429 })
        try {
            if (server.upgrade(req, { data: { user_id, device_id } })) {
                codePairing.forget(device_id)
                return
            }
        } catch (err) {
            console.error(err)
        }
        pairing.end(user_id)
        return new Response("expected websocket", { status: 426 })
    },
    websocket: {
        open: (ws) => startPairing(ws),
        message: () => { }, // client sends nothing
        close: (ws) => ws.data.stop?.(),
    },
})

// ---------------------------------------------------------------------------
// Private server: API
// ---------------------------------------------------------------------------

// Sending happens only while this instance holds the send lock (worker/leader.ts): during a deploy
// the new one answers its health checks at once but waits here until the old one has stopped.
const leader = new Leadership({
    connect: () => connectDatabase({ max: 1, idleTimeout: 0, maxLifetime: 0 }),
    onWaiting: () => notifyDiscord("error", "the worker is not sending: it cannot get the send lock (another worker holds it, or the database is unreachable)", "send-lock"),
    // The queue is in memory: after a start, a deploy or a lost lock, take the pending runs from the database at once.
    onHeld: () => {
        console.log("worker: holding the send lock")
        void sending.load()
    },
})
const sending = makeSending({ leader, connect, send: sendText, saveKeys: flushAuthWrites, closeAll })
leader.start()
let stopping = false

const testSend = makeTestSend(sendText)
const groups = makeGroups({ list: listGroups, icon: groupIcon })

/** A signed request that uses a device's connection right now, so only the holder of the send lock takes it. */
const connected = (handle: (body: unknown) => Promise<Response>) => async (req: Request) => {
    const raw = await req.text()
    if (raw.length > WORKER_MAX_BODY || !verifySignature(req, raw)) return Response.json({ error: "unauthorized" }, { status: 401 })
    if (stopping || !leader.held) return Response.json({ error: "session_unavailable" }, { status: 503 })
    return handle(safeJson(raw))
}

const verifySignature = makeVerifier()
const safeJson = (raw: string): unknown => { try { return JSON.parse(raw) } catch { return null } }

Bun.serve({
    port: apiPort,
    // Bytes: a character of WORKER_MAX_BODY takes at most 3.
    maxRequestBodySize: WORKER_MAX_BODY * 3,
    routes: {
        "/v1/enqueue": {
            POST: async (req) => {
                const raw = await req.text()
                if (raw.length > WORKER_MAX_BODY || !verifySignature(req, raw)) return Response.json({ error: "unauthorized" }, { status: 401 })
                // Refused, not dropped silently: the runs stay pending in the database for the next instance.
                if (stopping) return Response.json({ error: "shutting_down" }, { status: 503 })
                const parsed = parseEnqueue(safeJson(raw))
                if (!parsed) return Response.json({ error: "bad request" }, { status: 400 })
                const { runs, rejected } = parsed
                if (rejected.length) {
                    const report = rejected.map((r) => `${r.run_id} (${r.reason})`).join(", ")
                    console.error(`worker: rejected ${rejected.length} run(s): ${report}`)
                    reportError("worker enqueue", new Error(`rejected run(s): ${report}`))
                }
                const accepted = sending.push(runs)
                return Response.json({ accepted, duplicates: runs.length - accepted, rejected: rejected.length })
            },
        },
        // The web app's test messages (worker/test-send.ts).
        "/v1/test": { POST: connected(testSend) },
        // Pairing by link code, for assistants (worker/code-pairing.ts).
        "/v1/pair": { POST: connected(codePairing.start) },
        "/v1/pair/status": { POST: connected(codePairing.status) },
        // The groups of a device and a group's picture, for the import (worker/groups.ts).
        "/v1/groups": { POST: connected(groups.list) },
        "/v1/groups/icon": { POST: connected(groups.icon) },
    },
    fetch: () => new Response("not found", { status: 404 }),
})

// A deploy stops the worker with SIGTERM: finish and record the sends in progress, save the WhatsApp keys, and only then
// let the next instance send (worker/sending.ts). A second signal exits at once.
const shutdown = async () => {
    if (stopping) process.exit(1)
    stopping = true
    console.log("worker: stopping")
    const left = await sending.stop()
    if (left) {
        console.error(`worker: stopped with ${left} send(s) in progress, which may be sent again`)
        reportError("worker shutdown", new Error(`${left} send(s) still in progress; they may be sent again`))
        await Bun.sleep(1000) // the alert is not awaited
    }
    process.exit(0)
}
process.on("uncaughtException", (e) => (console.error("uncaught exception:", e), reportError("worker process", e)))
process.on("unhandledRejection", (e) => (console.error("unhandled rejection:", e), reportError("worker process", e)))
process.on("SIGTERM", () => void shutdown())
process.on("SIGINT", () => void shutdown())

console.log(`wa worker: pairing ws :${wsPort}, api :${apiPort}`)
