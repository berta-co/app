// The web app's group queries (/v1/groups, /v1/groups/icon): asked of WhatsApp on demand, nothing stored.
import { z } from "zod"
import { GROUPS_COOLDOWN_MS } from "../src/limits"
import { SendError } from "./process-run"

/** A group the device is in. `can_send` false: only its admins may write and the number is not one. */
export type WaGroup = { wa_id: string; name: string; can_send: boolean }

const listBody = z.object({ device_id: z.number().int().positive() })
const iconBody = z.object({ device_id: z.number().int().positive(), wa_id: z.string().regex(/^[0-9-]+@g\.us$/) })

const failure = (error: string, status: number) => Response.json({ error }, { status })
const failed = (what: string, e: unknown) => {
    const code = e instanceof SendError ? e.code : "internal"
    if (!(e instanceof SendError)) console.error(`${what} failed:`, e)
    return failure(code, code === "device_unpaired" ? 409 : 502)
}

type Deps = { list: (device_id: number) => Promise<WaGroup[]>; icon: (device_id: number, wa_id: string) => Promise<string | null> }

/** The bodies of the two routes (already authenticated) to their answers. One list per device per `GROUPS_COOLDOWN_MS`; a failed one does not count. */
export function makeGroups({ list, icon }: Deps, now: () => number = Date.now) {
    const lastList = new Map<number, number>()
    return {
        async list(body: unknown): Promise<Response> {
            const parsed = listBody.safeParse(body)
            if (!parsed.success) return failure("bad request", 400)
            const { device_id } = parsed.data
            const at = now()
            if (at - (lastList.get(device_id) ?? 0) < GROUPS_COOLDOWN_MS) return failure("too_soon", 429)
            lastList.set(device_id, at)
            try {
                return Response.json({ groups: await list(device_id) })
            } catch (e) {
                lastList.delete(device_id)
                return failed("group list", e)
            }
        },
        async icon(body: unknown): Promise<Response> {
            const parsed = iconBody.safeParse(body)
            if (!parsed.success) return failure("bad request", 400)
            try {
                return Response.json({ url: await icon(parsed.data.device_id, parsed.data.wa_id) })
            } catch (e) {
                return failed("group icon", e)
            }
        },
    }
}
