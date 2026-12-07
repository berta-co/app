// Pairing by link code, for assistants (MCP): the web app asks for a code, the user types it in WhatsApp, and the
// attempt's socket stays open here until it pairs or fails (/v1/pair, /v1/pair/status).
import { z } from "zod"
import { PAIR_CODES_PER_NUMBER_PER_HOUR, PAIR_TIMEOUT_MS, PHONE_DIGITS } from "../src/limits"
import { pairingDevice } from "../src/waitlist"
import type { OpenPairing, PairError } from "./pair-socket"
import type { PairingSlots } from "./pairing-slots"

const HOUR = 3600_000

const id = z.number().int().positive()
const startBody = z.object({ user_id: id, device_id: id, phone: z.string().regex(new RegExp(`^\\d{${PHONE_DIGITS.min},${PHONE_DIGITS.max}}$`)) })
const statusBody = z.object({ device_id: id })

const failure = (error: string, status: number) => Response.json({ error }, { status })

type Attempt = {
    /** Ends the attempt without an outcome and frees its place; resolves once it and those before it saved their keys. */
    retire: () => Promise<unknown>
}

export function makeCodePairing({ slots, open, now = Date.now, onFull }: { slots: PairingSlots; open: OpenPairing; now?: () => number; onFull?: () => void }) {
    const pending = new Map<number, Attempt>() // by user
    const outcomes = new Map<number, { status: "waiting" } | { status: "failed"; code: PairError }>() // by device
    const codes = new Map<string, number[]>() // when each number was given a place in the last hour
    const recent = (phone: string, at: number) => (codes.get(phone) ?? []).filter((t) => at - t < HOUR)

    return {
        async start(body: unknown): Promise<Response> {
            const parsed = startBody.safeParse(body)
            if (!parsed.success) return failure("bad request", 400)
            const { user_id, device_id, phone } = parsed.data
            const device = await pairingDevice(user_id, device_id)
            if (device === "waitlist") return failure("waitlist", 403)
            if (!device) return failure("not_found", 404)
            if (device.paired) return failure("already_paired", 409)

            // No await until the new attempt is registered, so requests arriving together cannot both pass.
            const at = now()
            if (recent(phone, at).length >= PAIR_CODES_PER_NUMBER_PER_HOUR) return failure("number_limit", 429)
            const old = pending.get(user_id)
            const refused = slots.refusal(user_id, at, old !== undefined)
            if (refused) {
                if (refused === "full") onFull?.()
                return failure(refused, 429)
            }
            const before = old?.retire() ?? Promise.resolve()
            slots.start(user_id, at)
            codes.set(phone, [...recent(phone, at), at])

            let respond!: (res: Response) => void
            const response = new Promise<Response>((resolve) => (respond = resolve))
            let running: ReturnType<OpenPairing> | undefined
            let over = false
            let asked = false
            /** Once per attempt: releasing the place twice could free a newer attempt's. */
            const end = (outcome?: PairError) => {
                if (over) return
                over = true
                pending.delete(user_id)
                slots.end(user_id)
                if (outcome) outcomes.set(device_id, { status: "failed", code: outcome })
                else outcomes.delete(device_id)
                respond(failure("pairing_failed", 502)) // no effect once the code was answered
            }
            const attempt: Attempt = {
                retire: () => {
                    end()
                    return Promise.all([before, running?.stop()])
                },
            }
            pending.set(user_id, attempt)
            outcomes.set(device_id, { status: "waiting" })

            await before
            if (!over)
                running = open({ user_id, device_id }, {
                    onQr: async (_qr, sock) => {
                        if (asked) return
                        asked = true
                        try {
                            const code = await sock.requestPairingCode(phone)
                            respond(Response.json({ code, expires_in: PAIR_TIMEOUT_MS / 1000 }))
                        } catch (e) {
                            if (over) return
                            console.error("pairing code failed:", e)
                            end("internal")
                            void running?.stop()
                        }
                    },
                    onPaired: () => end(),
                    onFailed: (code) => end(code),
                })
            return response
        },
        async status(body: unknown): Promise<Response> {
            const parsed = statusBody.safeParse(body)
            if (!parsed.success) return failure("bad request", 400)
            return Response.json(outcomes.get(parsed.data.device_id) ?? { status: "none" })
        },
        /** A QR pairing of this device started: what the last code attempt came to no longer matters. */
        forget(device_id: number): void {
            outcomes.delete(device_id)
        },
    }
}
