// The daily email limits: what a job may still send today.
import { beforeEach, expect, test } from "bun:test"
import { db } from "../db"
import { ALL_EMAILS, emailBudget, emailLimits, setEmailLimits } from "./email-limits"
import { EmailKind, logEmail } from "./funnel"
import { makeUser } from "./test-util"

beforeEach(async () => {
    await db.deleteFrom("email_limits").execute()
    await db.deleteFrom("email_sends").execute()
})

const count = (take: (kind: number) => boolean, kind: number) => Array.from({ length: 10 }, () => take(kind)).filter(Boolean).length

test("nothing is limited until it is set, except the phone email, which waits", async () => {
    const take = await emailBudget()
    expect(count(take, EmailKind.Pair)).toBe(10)
    expect(count(take, EmailKind.PhoneReady)).toBe(0)
})

test("a kind stops at its limit, counting what went today", async () => {
    const { user_id } = await makeUser()
    await setEmailLimits([{ kind: EmailKind.Pair, per_day: 3 }])
    await logEmail(user_id, EmailKind.Pair, crypto.randomUUID())
    await logEmail(user_id, EmailKind.Pair, crypto.randomUUID(), new Date(Date.now() - 2 * 86_400_000))
    expect(count(await emailBudget(), EmailKind.Pair)).toBe(2)
})

test("the total covers every kind, and emails that always go count towards it", async () => {
    const { user_id } = await makeUser()
    await setEmailLimits([{ kind: ALL_EMAILS, per_day: 4 }])
    await logEmail(user_id, EmailKind.Welcome, crypto.randomUUID())
    const take = await emailBudget()
    expect(count(take, EmailKind.Pair)).toBe(3)
    expect(count(take, EmailKind.Survey)).toBe(0)
})

test("saving again replaces a limit, and null lifts it", async () => {
    await setEmailLimits([{ kind: EmailKind.PhoneReady, per_day: 5 }])
    expect((await emailLimits()).get(EmailKind.PhoneReady)).toBe(5)
    await setEmailLimits([{ kind: EmailKind.PhoneReady, per_day: null }])
    expect((await emailLimits()).has(EmailKind.PhoneReady)).toBe(false)
})
