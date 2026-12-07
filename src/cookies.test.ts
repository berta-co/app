// There is no cookie consent banner because only necessary and preference storage is used (docs/cookies.md). A page that
// starts setting another cookie, or loading someone else's script, has to revisit that decision.
import { expect, test } from "bun:test"
import app from "./app"

test("public pages set only the language cookie and load only our own scripts", async () => {
    for (const path of ["/en", "/he/pricing", "/en/guide", "/en/blog", "/en/feedback", "/en/privacy?utm_source=x&fbclid=abc"]) {
        const res = await app.request(path)
        expect(res.status).toBe(200)
        expect(res.headers.getSetCookie().map((c) => c.split("=")[0])).toEqual(["lang"])
        expect(await res.text()).not.toMatch(/<script[^>]*\ssrc="(https?:)?\/\//)
    }
})

test("the privacy policy lists what is stored in the browser", async () => {
    const html = await (await app.request("/en/privacy")).text()
    for (const part of ["Cloudflare sets a short-lived security cookie", "Dodo Payments", "No analytics or advertising cookies"]) {
        expect(html.slice(html.indexOf("<h2>Cookies</h2>"))).toContain(part)
    }
})
