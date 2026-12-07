// A user has 2 devices, plus 1 per bought add-on.
import { expect, setDefaultTimeout, test } from "bun:test"
import { config } from "../config"
import { db } from "../db"
import app from "./app"
import { handleDodoEvent } from "./billing"
import { ADDON, BASE } from "./limits"
import { getUsage } from "./quota"
import { cookieFor, makeUser } from "./test-util"

setDefaultTimeout(60_000)
const add = (user_id: number) => app.request("/dash/devices", { method: "POST", headers: { "content-type": "application/json", cookie: cookieFor(user_id), origin: "http://localhost" }, body: JSON.stringify({ name: "d" }) })
const count = async (user_id: number) => (await db.selectFrom("devices").select("device_id").where("user_id", "=", user_id).execute()).length

test("2 devices are included and 1 more costs $9.90", () => {
    expect([BASE.devices, ADDON.devices, ADDON.priceUsd]).toEqual([2, 1, 9.9])
})

test("a third device is refused with a limit error", async () => {
    const u = await makeUser()
    expect([(await add(u.user_id)).status, (await add(u.user_id)).status]).toEqual([201, 201])
    const third = await add(u.user_id)
    expect(third.status).toBe(429)
    expect(await third.json()).toMatchObject({ error: "limit", resource: "devices", limit: 2 })
    expect(await count(u.user_id)).toBe(2)
    expect((await getUsage(u.user_id)).devices).toEqual({ used: 2, limit: 2, purchased: 0 })
})

test("parallel requests cannot pass the limit", async () => {
    const u = await makeUser()
    await Promise.all(Array.from({ length: 8 }, () => add(u.user_id)))
    expect(await count(u.user_id)).toBe(2)
})

test("the add-on raises the limit by 1 per payment, and a refund takes it back", async () => {
    const products = config.dodo.products.test
    const saved = products.devices_1
    products.devices_1 = "pdt_test_devices_1"
    try {
        const u = await makeUser()
        const payment_id = `pay_${crypto.randomUUID()}`
        expect(await handleDodoEvent({ type: "payment.succeeded", data: { payment_id, metadata: { user_id: String(u.user_id) }, product_cart: [{ product_id: "pdt_test_devices_1" }] } })).toBe("fulfilled")
        expect((await getUsage(u.user_id)).devices).toEqual({ used: 0, limit: 3, purchased: 1 })
        await handleDodoEvent({ type: "refund.succeeded", data: { payment_id } })
        expect((await getUsage(u.user_id)).devices.limit).toBe(2)
    } finally {
        if (saved === undefined) delete products.devices_1
        else products.devices_1 = saved
    }
})
