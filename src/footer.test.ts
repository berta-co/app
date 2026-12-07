import { expect, setDefaultTimeout, test } from "bun:test"
import { config } from "../config"
import { db } from "../db"
import { seedOneTime, seedRun, seedSchedule } from "./test-seed"
import { listSchedules } from "./api"
import { handleDodoEvent } from "./billing"
import { grantCredits } from "./credits"
import { getCreditsView } from "./dash-data"
import { hasFooter } from "./footer"
import { setPushSpy } from "./push"
import { resolve, shouldSend } from "./should-send"
import { FREE_CREDITS } from "./limits"
import { makeUser } from "./test-util"

setDefaultTimeout(60_000)

const P = config.dodo.products.test
const buy = async (user_id: number, sku: keyof typeof P) => {
    const payment_id = "pay_" + crypto.randomUUID()
    await handleDodoEvent({ type: "payment.succeeded", data: { payment_id, metadata: { user_id: String(user_id) }, product_cart: [{ product_id: P[sku] }] } })
    return payment_id
}
const refund = (payment_id: string) => handleDodoEvent({ type: "refund.succeeded", data: { payment_id } })
/** The text the worker would send for the run now, or null when there is nothing to send. */
const messageOf = async (run_id: number) => (await resolve((await shouldSend(run_id))!))?.text ?? null

test("a new account has the footer; a gift is not a purchase", async () => {
    const u = await makeUser()
    expect(await hasFooter(u.user_id)).toBe(true)
    await grantCredits(u.user_id, 100)
    expect(await hasFooter(u.user_id)).toBe(true)
})

for (const sku of ["credits_100", "contacts_50"] as const)
    test(`buying ${sku} removes the footer, refunding it brings it back`, async () => {
        const u = await makeUser()
        const payment = await buy(u.user_id, sku)
        expect(await hasFooter(u.user_id)).toBe(false)
        await refund(payment)
        expect(await hasFooter(u.user_id)).toBe(true)
    })

test("one refunded payment of two leaves the footer removed", async () => {
    const u = await makeUser()
    const first = await buy(u.user_id, "credits_100")
    await buy(u.user_id, "templates_5")
    await refund(first)
    expect(await hasFooter(u.user_id)).toBe(false)
})

test("what is sent ends with the footer until a purchase, also for an already planned run", async () => {
    const s = await seedSchedule()
    const run_id = await seedRun(s, new Date())
    expect(await messageOf(run_id)).toBe("Hi Ann\n\nberta.co")
    await buy(s.user_id, "credits_100")
    expect(await messageOf(run_id)).toBe("Hi Ann")
})

test("a one-time message gets the footer too", async () => {
    const s = await seedSchedule()
    expect(await messageOf(await seedOneTime(s, { body: "Now" }))).toBe("Now\n\nberta.co")
})

test("a message that renders blank is not sent as just the footer: a failed run, free", async () => {
    for (const body of ["{{last_name}}", "{{last_name}} {{last_name}}"]) {
        const s = await seedSchedule({ body })
        await db.updateTable("contacts").set({ last_name: "" }).where("contact_id", "=", s.contact_id).execute()
        expect(await messageOf(await seedRun(s, new Date()))).toBeNull()
        expect(await db.selectFrom("sent").select(["status", "error"]).where("user_id", "=", s.user_id).execute()).toEqual([{ status: "failed", error: "the message is empty" }])
        expect((await getCreditsView(s.user_id)).balance).toBe(FREE_CREDITS)
    }
})

test("previews and the dashboard say whether the footer applies", async () => {
    const s = await seedSchedule()
    expect((await listSchedules(s.user_id))[0]!.message).toBe("Hi Ann\n\nberta.co")
    expect((await getCreditsView(s.user_id)).footer).toBe(true)
    await buy(s.user_id, "credits_100")
    expect((await listSchedules(s.user_id))[0]!.message).toBe("Hi Ann")
    expect((await getCreditsView(s.user_id)).footer).toBe(false)
})

test("a purchase and its refund refresh the notice and the previews", async () => {
    const u = await makeUser()
    const seen = new Set<string>()
    setPushSpy((id, stores) => {
        if (id === u.user_id) for (const s of [stores].flat()) seen.add(s)
    })
    try {
        const payment = await buy(u.user_id, "contacts_50")
        expect([...seen]).toEqual(expect.arrayContaining(["credits", "schedules", "limits"]))
        seen.clear()
        await refund(payment)
        expect([...seen]).toEqual(expect.arrayContaining(["credits", "schedules", "limits"]))
    } finally {
        setPushSpy(null)
    }
})
