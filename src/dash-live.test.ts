import { expect, setDefaultTimeout, test } from "bun:test"
import { db } from "../db"
import app from "./app"
import { cookieFor, makeUser } from "./test-util"

setDefaultTimeout(60_000)

const page = async (user_id: number) => {
    const res = await app.request("/en/dash", { headers: { cookie: cookieFor(user_id) } })
    expect(res.status).toBe(200)
    return res.text()
}
const bootOf = (html: string) => {
    const m = /<script id="boot" type="application\/json">([\s\S]*?)<\/script>/.exec(html)
    expect(m).not.toBeNull()
    return JSON.parse(m![1]!)
}

test("the dashboard is a thin shell: a mount point, the embedded initial state and the client bundle", async () => {
    const u = await makeUser()
    const html = await page(u.user_id)
    expect(html).toContain('<div id="root"></div>')
    expect(html).toMatch(/src="\/build\/main\.js(\?v=[0-9A-Za-z]{16})?"/)
    expect(html).not.toContain("private_key") // only the public web config reaches the page
    const boot = bootOf(html)
    expect(Object.keys(boot).sort()).toEqual(["apps", "contacts", "credit_packs", "credits", "devices", "env", "group_schedules", "groups", "limits", "me", "onboarding", "schedules", "templates"])
    expect(boot.me).toEqual({ timezone: "UTC" })
    expect(boot.credits).toEqual({ balance: 42, granted: 42, low: false, sent_30d: 0, days_left: null, footer: true })
    expect(boot.limits).toMatchObject({ max_contacts: 50 })
    expect(boot.contacts).toEqual([])
    expect(boot.env).toMatchObject({ dodoMode: expect.any(String), mcpUrl: expect.stringContaining("/mcp"), wsUrl: expect.stringContaining("/wa/pair") })
    expect(boot.env.firebase).toBeDefined()
    // The Usage tab's catalog and thresholds come from the server (prices live on the Dodo products).
    expect(boot.env.packs).toEqual([{ sku: "credits_100", credits: 100, priceUsd: 19 }, { sku: "credits_350", credits: 350, priceUsd: 49 }, { sku: "credits_1000", credits: 1000, priceUsd: 99 }])
    expect(boot.env.addons.map((a: { sku: string }) => a.sku)).toEqual(["contacts_50", "groups_5", "templates_5", "schedules_50", "devices_1", "daily_messages_20"])
    expect(boot.env.addonPriceUsd).toBe(9.9)
    expect(boot.env.lowCredits).toBe(10)
    expect(html).toMatch(/src="\/dodo-checkout\.js(\?v=[0-9A-Za-z]{16})?"/) // the vendored checkout overlay (UMD global)
})

test("data containing </script> cannot end the boot block early or inject markup", async () => {
    const u = await makeUser()
    const evil = "</script><img src=x onerror=alert(1)> <!--"
    await db.insertInto("contacts").values({ user_id: u.user_id, first_name: evil, last_name: "", phone: "15550000001" }).execute()
    await db.insertInto("devices").values({ user_id: u.user_id, name: evil.slice(0, 32) }).execute()
    const html = await page(u.user_id)
    const boot = bootOf(html)
    expect(boot.contacts[0].first_name).toBe(evil)
    expect(html).not.toContain("<img src=x")
    expect(html.match(/<script id="boot"/g)).toHaveLength(1)
    // Exactly the boot block, the checkout and lang-menu scripts and the bundle script end with </script>; nothing from the data adds another.
    expect(html.match(/<\/script>/g)).toHaveLength(4)
})

test("logged-out visitors still get the logged-out page, and the SDK bundle and service worker are served", async () => {
    const res = await app.request("/en/dash")
    expect(res.status).toBe(200)
    expect(await res.text()).not.toContain('id="boot"')
    for (const path of ["/firebase-messaging.js", "/firebase-messaging-sw.js"]) expect((await app.request(path)).status).toBe(200)
})
