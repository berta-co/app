import { asset } from "./assets"
import { expect, setDefaultTimeout, test } from "bun:test"
import app from "./app"
import { cookieFor, makeUser } from "./test-util"

setDefaultTimeout(60_000)

const get = (path: string, cookie?: string) => app.request(path, { headers: cookie ? { cookie } : {} })

test("logged-out /dash is a login page (no redirect) that loads the popup script", async () => {
    const res = await get("/en/dash")
    expect(res.status).toBe(200)
    const html = await res.text()
    expect(html).toContain("Login with Google")
    expect(html).toContain("data-login")
    expect(html).toContain(`src="${asset("/login.js")}"`)
})

test("other /dash routes still redirect to /login", async () => {
    const res = await get("/dash/anything")
    expect(res.status).toBe(302)
    expect(res.headers.get("location")).toBe("/login")
})

test("logged-out /feedback: disabled form and votes, login button, script", async () => {
    const html = await (await get("/en/feedback")).text()
    expect(html).toContain("data-login")
    expect(html).toContain(`src="${asset("/login.js")}"`)
    expect(html).toMatch(/<textarea[^>]*disabled/)
})

test("logged-in /feedback does not load the popup script", async () => {
    const u = await makeUser()
    expect(await (await get("/en/feedback", cookieFor(u.user_id))).text()).not.toContain("/login.js")
})

test("popup login: a logged-in visitor gets the done page; ?popup only sets a cookie when logged out", async () => {
    const u = await makeUser()
    const done = await get("/login?popup=1", cookieFor(u.user_id))
    expect(done.status).toBe(200)
    expect(await done.text()).toContain("data-login-done")
    const start = await get("/login?popup=1")
    expect(start.status).toBe(302)
    expect(start.headers.get("set-cookie")).toContain("login_popup=1")
    expect((await get("/login")).headers.get("set-cookie") ?? "").not.toContain("login_popup")
})

test("/login.js is served", async () => {
    const res = await get("/login.js")
    expect(res.status).toBe(200)
    expect(await res.text()).toContain("BroadcastChannel")
})
