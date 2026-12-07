// Test double of the Baileys socket a pairing uses (pair-socket.test.ts, code-pairing.test.ts).
import { EventEmitter } from "node:events"
import type { AuthenticationState } from "@whiskeysockets/baileys"
import type { PairSocket } from "./pair-socket"

export function fakeSockets(code: () => Promise<string> = async () => "ABCD1234") {
    const made: FakeSocket[] = []
    const makeSocket = (auth: AuthenticationState): PairSocket => {
        const ev = new EventEmitter()
        const socket: FakeSocket = {
            auth,
            ev,
            ended: false,
            asked: [],
            update: (u) => void ev.emit("connection.update", u),
            close: (statusCode) => void ev.emit("connection.update", { connection: "close", lastDisconnect: { error: { output: { statusCode } } } }),
        }
        made.push(socket)
        return {
            ev: ev as unknown as PairSocket["ev"],
            end: async () => void (socket.ended = true),
            requestPairingCode: async (phone: string) => {
                socket.asked.push(phone)
                return code()
            },
        }
    }
    return { made, makeSocket }
}

export type FakeSocket = {
    auth: AuthenticationState
    ev: EventEmitter
    ended: boolean
    /** The numbers a code was requested for. */
    asked: string[]
    update: (u: object) => void
    close: (statusCode: number) => void
}

/** Waits until `ready` answers something truthy. */
export async function until<T>(ready: () => T | Promise<T>, ms = 5000): Promise<NonNullable<T>> {
    const end = Date.now() + ms
    for (;;) {
        const value = await ready()
        if (value) return value as NonNullable<T>
        if (Date.now() > end) throw new Error("timed out waiting")
        await Bun.sleep(5)
    }
}
