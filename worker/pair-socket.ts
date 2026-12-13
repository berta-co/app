// One pairing attempt over its own WhatsApp socket: the QR pairing (wa.ts) and the link code (code-pairing.ts).
import makeWASocket, { Browsers, DisconnectReason, makeCacheableSignalKeyStore, type AuthenticationState, type WASocket } from "@whiskeysockets/baileys"
import { sql } from "kysely"
import { db } from "../db"
import { PAIR_RECONNECTS, PAIR_TIMEOUT_MS } from "../src/limits"
import { notifyUser } from "../src/push"
import { rewardReferral } from "../src/referrals"
import { resetDevice, type DbAuthState } from "./authstate"
import { waVersion } from "./wa-version"

export type PairError = "timeout" | "logged_out" | "duplicate" | "internal"
export type PairSocket = Pick<WASocket, "ev" | "end" | "requestPairingCode">
export type MakePairSocket = (auth: AuthenticationState) => PairSocket
export type PairEvents = {
    onQr: (qr: string, sock: PairSocket) => void
    onPaired: (phone_number: string) => void
    onFailed: (code: PairError) => void
}
export type PairDeps = { makeSocket: MakePairSocket; afterPaired: (device_id: number) => void; timeoutMs?: number }
/** Exactly one of `onPaired` / `onFailed` fires, or neither after `stop`, which resolves once the keys are saved. */
export type OpenPairing = (target: { user_id: number; device_id: number }, events: PairEvents) => { stop: () => Promise<void> }

export const makeBaileysPairSocket: MakePairSocket = (auth) =>
    makeWASocket({
        ...waVersion.options(),
        auth: { creds: auth.creds, keys: makeCacheableSignalKeyStore(auth.keys) },
        browser: Browsers.macOS("Chrome"),
        syncFullHistory: false,
    })

const statusCode = (err: unknown): number | undefined => (err as { output?: { statusCode?: number } } | undefined)?.output?.statusCode

const isUniqueViolation = (err: unknown) => (err as { errno?: string } | undefined)?.errno === "23505"

export function makeOpenPairing({ makeSocket, afterPaired, timeoutMs = PAIR_TIMEOUT_MS }: PairDeps): OpenPairing {
    return ({ user_id, device_id }, events) => {
        let sock: PairSocket | undefined
        let auth: DbAuthState | undefined
        let done = false
        let linked = false // the phone accepted the pairing: the credentials are good for a login
        let reconnects = 0

        const close = () => {
            if (done) return false
            done = true
            clearTimeout(timer)
            sock?.ev.removeAllListeners("connection.update")
            sock?.ev.removeAllListeners("creds.update")
            sock?.end(undefined)
            return true
        }
        const fail = (code: PairError) => void (close() && events.onFailed(code))
        let timer = setTimeout(() => fail("timeout"), timeoutMs)

        const open = ({ state, saveCreds, flush }: DbAuthState) => {
            sock = makeSocket(state)
            const current = sock
            current.ev.on("creds.update", () => void saveCreds().catch(console.error))
            current.ev.on("connection.update", async ({ connection, lastDisconnect, qr, isNewLogin }) => {
                if (done || current !== sock) return
                if (isNewLogin) linked = true
                if (qr) events.onQr(qr, current)

                if (connection === "open") {
                    clearTimeout(timer) // paired on WhatsApp's side: from here only saving it can fail
                    const phone = state.creds.me?.id.split(":")[0]?.split("@")[0]
                    if (!phone) return fail("internal")
                    try {
                        await flush()
                        await db.updateTable("devices").set({ phone_number: phone, paired: true, paired_at: sql`coalesce(paired_at, now())` }).where("device_id", "=", device_id).execute()
                    } catch (err) {
                        if (!isUniqueViolation(err)) console.error(err)
                        return fail(isUniqueViolation(err) ? "duplicate" : "internal")
                    }
                    void notifyUser(user_id, ["devices", "onboarding"])
                    // The friend of a referral paired: the referrer's credits (once). Failing here never fails the pairing.
                    void rewardReferral(user_id).catch((err) => console.error("referral reward failed:", err))
                    afterPaired(device_id)
                    if (done) return
                    events.onPaired(phone)
                    close()
                } else if (connection === "close") {
                    const code = statusCode(lastDisconnect?.error)
                    console.log(`pairing of device ${device_id}: socket closed (${code ?? "?"} ${lastDisconnect?.error?.message ?? ""}${linked ? ", after linking" : ""})`)
                    // Once the phone links, WhatsApp drops the socket and expects a login with the saved creds. It says so
                    // with restartRequired, but the socket may also just close, and the phone waits until we are back.
                    if (code === DisconnectReason.restartRequired || (linked && code !== DisconnectReason.loggedOut && reconnects < PAIR_RECONNECTS)) {
                        // The first reconnect gets a full window, however late the user was.
                        if (reconnects++ === 0) {
                            clearTimeout(timer)
                            timer = setTimeout(() => fail("timeout"), timeoutMs)
                        }
                        return open({ deviceId: device_id, state, saveCreds, flush })
                    }
                    await flush().catch(() => { })
                    fail(code === DisconnectReason.loggedOut ? "logged_out" : code === DisconnectReason.timedOut ? "timeout" : "internal")
                }
            })
        }

        const started = (async () => {
            try {
                auth = await resetDevice(device_id)
                if (!done) open(auth) // stopped (or timed out) while resetting: the device just stays unpaired
            } catch (err) {
                console.error(err)
                fail("internal")
            }
        })()

        return {
            stop: async () => {
                close()
                await started
                await auth?.flush().catch(console.error)
            },
        }
    }
}
