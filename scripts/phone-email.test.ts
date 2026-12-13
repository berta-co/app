// The one-off "you can now set up from your phone" email: who gets it, and only once.
import { expect, setDefaultTimeout, test } from "bun:test"
import { db } from "../db"
import type { EmailInput, SendResult } from "../src/email"
import { makeUser, untagged } from "../src/test-util"
import { phoneEmailDue, sendPhoneEmails } from "./phone-email"

setDefaultTimeout(60_000)

const BEFORE = new Date("2026-01-01T00:00:00Z")

async function account(o: { created?: string; activated?: boolean; optedOut?: boolean; paired?: boolean; lang?: "en" | "es" } = {}) {
    const { user_id } = await makeUser()
    const { email } = await db
        .updateTable("users")
        .set({ created_at: new Date(o.created ?? "2025-12-01T00:00:00Z"), activated_at: o.activated === false ? null : new Date(), email_opt_out_at: o.optedOut ? new Date() : null, lang: o.lang ?? "en" })
        .where("user_id", "=", user_id)
        .returning("email")
        .executeTakeFirstOrThrow()
    if (o.paired) await db.insertInto("devices").values({ user_id, name: "d", paired: false, paired_at: new Date() }).execute()
    return { user_id, email }
}

const collect = (sent: EmailInput[]) => async (emails: EmailInput[]): Promise<SendResult[]> => emails.map((e) => (sent.push(untagged(e)), { id: "re_test" }))

test("goes to never-paired, activated, subscribed accounts made before the date, once, in their language", async () => {
    const yes = await account({ lang: "es" })
    const no = [await account({ paired: true }), await account({ optedOut: true }), await account({ activated: false }), await account({ created: "2026-02-01T00:00:00Z" })]
    const due = (await phoneEmailDue(BEFORE)).map((u) => u.user_id)
    expect(due).toContain(yes.user_id)
    for (const u of no) expect(due).not.toContain(u.user_id)

    const sent: EmailInput[] = []
    await sendPhoneEmails(BEFORE, { sendMany: collect(sent) })
    const mine = sent.filter((e) => e.to === yes.email)
    expect(mine).toHaveLength(1)
    expect(mine[0]!.subject).toBe("Ahora puedes configurar berta.co desde tu teléfono")
    expect(mine[0]!.text).toContain("/es/dash?utm_source=email&utm_medium=reminder&utm_campaign=phone")
    expect(mine[0]!.headers!["List-Unsubscribe"]).toContain("/unsubscribe/")

    await sendPhoneEmails(BEFORE, { sendMany: collect(sent) })
    expect(sent.filter((e) => e.to === yes.email)).toHaveLength(1)
})

test("a limit sends that many and leaves the rest due", async () => {
    await account()
    await account()
    const before = (await phoneEmailDue(BEFORE)).length
    const sent: EmailInput[] = []
    expect(await sendPhoneEmails(BEFORE, { limit: 1, sendMany: collect(sent) })).toEqual({ sent: 1, failed: 0 })
    expect(await phoneEmailDue(BEFORE)).toHaveLength(before - 1)
})
