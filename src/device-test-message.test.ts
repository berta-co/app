// The Devices tab's test message is written in the language the user is using (the `lang` cookie, then Accept-Language).
import { expect, test } from "bun:test"
import { db } from "../db"
import app from "./app"
import { LANGS, langs } from "./i18n/langs"
import { TEST_MESSAGE_MAX, DEVICE_NAME_MAX } from "./limits"
import { cookieFor, makeUser } from "./test-util"

/** Presses the button with these headers and returns the message the worker was asked to send. */
async function sent(headers: { cookie?: string; "accept-language"?: string }) {
    const u = await makeUser()
    const { device_id } = await db.insertInto("devices").values({ user_id: u.user_id, name: "Mine", phone_number: "972500000000", paired: true }).returning("device_id").executeTakeFirstOrThrow()
    const real = globalThis.fetch
    let message = ""
    globalThis.fetch = (async (_url: unknown, init: { body: string }) => {
        message = JSON.parse(init.body).message
        return Response.json({ ok: true })
    }) as unknown as typeof fetch
    try {
        const res = await app.request(`/dash/devices/${device_id}/test`, { method: "POST", headers: { ...headers, cookie: [cookieFor(u.user_id), headers.cookie].filter(Boolean).join("; ") } })
        expect(res.status).toBe(200)
    } finally {
        globalThis.fetch = real
    }
    return message
}

test("the test message is in the user's language", async () => {
    expect(await sent({ cookie: "lang=he" })).toBe(langs.he.dash.devices.testMessage("Mine"))
    expect(await sent({ "accept-language": "he-IL,he;q=0.9" })).toBe(langs.he.dash.devices.testMessage("Mine"))
    expect(await sent({ cookie: "lang=en", "accept-language": "he" })).toBe(langs.en.dash.devices.testMessage("Mine"))
})

test("every language's test message names the device and fits the worker's limit", () => {
    const name = "x".repeat(DEVICE_NAME_MAX)
    for (const lang of LANGS) {
        const message = langs[lang].dash.devices.testMessage(name)
        expect(message).toContain(name)
        expect(message.length).toBeLessThanOrEqual(TEST_MESSAGE_MAX)
    }
})
