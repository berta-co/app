import { expect, test } from "bun:test"
import type { GroupMetadata } from "@whiskeysockets/baileys"
import { GROUPS_COOLDOWN_MS } from "../src/limits"
import { makeGroups } from "./groups"
import { SendError } from "./process-run"
import { groupsOf } from "./sessions"

test("groupsOf: communities are left out; in an admins-only group the number must be one, by phone or LID", () => {
    const g = (subject: string, extra: Partial<GroupMetadata> = {}) => ({ id: `${subject}@g.us`, subject, owner: undefined, participants: [], ...extra }) as GroupMetadata
    const me = ["972500000000:12@s.whatsapp.net", "555:12@lid"]
    const out = groupsOf(
        [
            g("e community", { isCommunity: true }),
            g("d open", { participants: [{ id: "1@lid" }] }),
            g("c admin by lid", { announce: true, participants: [{ id: "555@lid", admin: "admin" }] }),
            g("b admin by phone", { announce: true, participants: [{ id: "9@lid", phoneNumber: "972500000000@s.whatsapp.net", admin: "superadmin" }] }),
            g("a member", { announce: true, participants: [{ id: "555@lid" }, { id: "9@lid", admin: "admin" }] }),
        ],
        me,
    )
    expect(out.map((x) => [x.name, x.can_send])).toEqual([["a member", false], ["b admin by phone", true], ["c admin by lid", true], ["d open", true]])
})

test("one list per device per cooldown; a failed one does not count", async () => {
    let now = 1_000_000
    let fail = true
    const groups = makeGroups({ list: async () => { if (fail) throw new SendError("session_unavailable", "no", true); return [] }, icon: async () => null }, () => now)
    const list = (device_id: number) => groups.list({ device_id })
    expect((await list(1)).status).toBe(502)
    fail = false
    expect((await list(1)).status).toBe(200)
    expect((await list(1)).status).toBe(429)
    expect((await list(2)).status).toBe(200)
    now += GROUPS_COOLDOWN_MS
    expect((await list(1)).status).toBe(200)
})

test("bad bodies are refused, and an unpaired device says so", async () => {
    const groups = makeGroups({ list: async () => [], icon: async () => { throw new SendError("device_unpaired", "no", false) } })
    expect((await groups.list({})).status).toBe(400)
    expect((await groups.icon({ device_id: 1, wa_id: "972500000000@s.whatsapp.net" })).status).toBe(400)
    expect((await groups.icon({ device_id: 1, wa_id: "1@g.us" })).status).toBe(409)
})
