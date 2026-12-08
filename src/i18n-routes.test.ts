import { asset } from "./assets"
import { expect, setDefaultTimeout, test } from "bun:test"
import app from "./app"
import { cookieFor, makeUser } from "./test-util"

setDefaultTimeout(60_000)

const get = (path: string, headers: Record<string, string> = {}) => app.request(path, { headers })

test("pages without a language redirect to the visitor's: cookie, then Accept-Language, then English", async () => {
    for (const path of ["/", "/about", "/pricing", "/guide", "/privacy", "/terms", "/feedback", "/dash"]) {
        const res = await get(path)
        expect(res.headers.get("location")).toBe(`/en${path === "/" ? "" : path}`)
        expect(res.status).toBe(301) // no cookie and no Accept-Language: a crawler, told the address is permanent
    }
    expect((await get("/pricing", { "accept-language": "fr" })).status).toBe(302)
    expect((await get("/pricing", { cookie: "lang=en" })).status).toBe(302)
    expect((await get("/pricing", { "accept-language": "he-IL,he;q=0.9,en;q=0.8" })).headers.get("location")).toBe("/he/pricing")
    expect((await get("/pricing", { "accept-language": "he", cookie: "lang=en" })).headers.get("location")).toBe("/en/pricing")
    expect((await get("/dash?x=1", { cookie: "lang=he" })).headers.get("location")).toBe("/he/dash?x=1")
})

test("each language serves its own page with lang, dir and links that keep the prefix; the URL language is remembered", async () => {
    const he = await get("/he/pricing")
    expect(he.status).toBe(200)
    const html = await he.text()
    expect(html).toContain('<html lang="he" dir="rtl">')
    expect(html).toContain("מחירים")
    expect(html).toContain('href="/he/about"')
    expect(html).toContain('href="/en/pricing"') // the switcher keeps the page
    expect(he.headers.get("set-cookie")).toContain("lang=he")
    const en = await (await get("/en/pricing")).text()
    expect(en).toContain('<html lang="en" dir="ltr">')
    expect(en).toContain("Credit packs")
    expect((await get("/fr/pricing")).status).toBe(404)
})

test("home and the shared pages exist in every language", async () => {
    for (const lang of ["en", "he", "es", "pt"]) for (const path of ["", "/about", "/guide", "/privacy", "/terms"]) expect((await get(`/${lang}${path}`)).status).toBe(200)
})

test("every script the guide loads is served", async () => {
    const html = await (await get("/en/guide")).text()
    const scripts = [...html.matchAll(/<script src="([^"]+)"/g)].map((m) => m[1]!)
    expect(scripts).toContain(asset("/guide-hash.js"))
    for (const src of scripts) expect([src, (await get(src)).status]).toEqual([src, 200])
})

test("the dashboard shell is served per language with the language in its embedded state", async () => {
    const u = await makeUser()
    const html = await (await get("/he/dash", { cookie: cookieFor(u.user_id) })).text()
    expect(html).toContain('dir="rtl"')
    expect(JSON.parse(/<script id="boot" type="application\/json">([\s\S]*?)<\/script>/.exec(html)![1]!).env.lang).toBe("he")
})

test("the JSON under /dash and /api stays unprefixed", async () => {
    expect((await get("/dash/credits")).headers.get("location")).toBe("/login")
    expect((await get("/en/dash/credits")).status).toBe(404)
})

test("the pricing page states the 24 hour message limit and its add-on", async () => {
    const en = await (await get("/en/pricing")).text()
    expect(en).toContain("50 messages in any 24 hours")
    expect(en).toContain("+20 messages per 24 hours")
    const he = await (await get("/he/pricing")).text()
    expect(he).toContain("50 הודעות בכל 24 שעות")
    expect(he).toContain("+20 הודעות ב-24 שעות")
})
