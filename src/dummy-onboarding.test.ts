// The public preview of the onboarding (/dummy-onboarding): anonymous, never indexed or cached, and nothing leaves the browser.
import { expect, setDefaultTimeout, test } from "bun:test"
import app from "./app"
import { LANGS } from "./i18n/langs"
import { setMeta } from "./meta"
import { setPostHog } from "./posthog"

setDefaultTimeout(60_000)

const boot = (page: string) => JSON.parse(/<script id="boot" type="application\/json">([^<]*)<\/script>/.exec(page)![1]!.replace(/\\u([0-9a-f]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16))))

for (const lang of LANGS) {
    test(`/${lang}/dummy-onboarding is public, noindex and not cached`, async () => {
        const res = await app.request(`/${lang}/dummy-onboarding`)
        expect(res.status).toBe(200)
        expect(res.headers.get("x-robots-tag")).toContain("noindex")
        expect(res.headers.get("cache-control")).toBe("no-store")
        const page = await res.text()
        const data = boot(page)
        expect(data.dummy).toBe(true)
        expect(data.env.lang).toBe(lang)
        expect(data.step).toBe("questionnaire")
        expect(data.env.assets.qrcode).toContain("qrcode")
        expect(page).toContain("/build/main.js")
        expect(page).toContain(`<html lang="${lang}" dir="${lang === "he" ? "rtl" : "ltr"}"`)
    })
}

test("the query picks the step and the pairing default", async () => {
    const data = boot(await (await app.request("/en/dummy-onboarding?step=test&mobile=1&fail=1")).text())
    expect(data).toMatchObject({ step: "test", pairing: "code", fail: true })
    expect(boot(await (await app.request("/en/dummy-onboarding?step=nope&desktop=1")).text())).toMatchObject({ step: "questionnaire", pairing: "qr", fail: false })
})

test("without a query it starts at the first step, the questionnaire", async () => {
    expect(boot(await (await app.request("/he/dummy-onboarding")).text())).toMatchObject({ step: "questionnaire", pairing: null, fail: false })
})

test("the unprefixed URL goes to the visitor's language page", async () => {
    const res = await app.request("/dummy-onboarding?step=test", { headers: { "accept-language": "es" } })
    expect([301, 302]).toContain(res.status)
    expect(res.headers.get("location")).toBe("/es/dummy-onboarding?step=test")
})

test("the page is not in the sitemap and sends no analytics", async () => {
    expect(await (await app.request("/sitemap.xml")).text()).not.toContain("dummy-onboarding")
    const sent: string[] = []
    const spy = (async (url: unknown) => {
        sent.push(String(url))
        return new Response("{}")
    }) as unknown as typeof fetch
    setPostHog(spy)
    setMeta(spy)
    try {
        expect((await app.request("/en/dummy-onboarding")).status).toBe(200)
        expect([301, 302]).toContain((await app.request("/dummy-onboarding", { headers: { "accept-language": "es" } })).status)
        await new Promise((r) => setTimeout(r, 50))
        expect(sent).toEqual([])
    } finally {
        setPostHog(null)
        setMeta(null)
    }
})
