import { asset } from "./assets"
import { expect, test } from "bun:test"
import app from "./app"
import { TAB_IDS } from "./tabs"

const SECTIONS = ["start", ...TAB_IDS.filter((id) => id !== "connections"), "mcp"] // the Connections tab has no guide section of its own: "mcp" covers it

test("the guide follows the dashboard tab order, with the side table of contents and an icon on every section", async () => {
    for (const lang of ["en", "he", "es", "pt"]) {
        const html = await (await app.request(`/${lang}/guide`)).text()
        const toc = /<nav class="guide-toc"[\s\S]*?<\/nav>/.exec(html)![0]
        expect([...toc.matchAll(/<a href="#([a-z]+)"><svg/g)].map((m) => m[1])).toEqual(SECTIONS)
        expect([...html.matchAll(/<h2 id="([a-z]+)"><svg/g)].map((m) => m[1])).toEqual(SECTIONS)
        expect(html).not.toMatch(/\{(copy|slideshow|prefix|walkthrough|animation)/)
    }
})

test("every command and URL to paste is in its own copy box", async () => {
    const url = "https://berta.co/mcp"
    for (const lang of ["en", "he", "es", "pt"]) {
        const html = await (await app.request(`/${lang}/guide`)).text()
        const boxes = [...html.matchAll(/<div class="snippet"><code>([^<]*)<\/code><button type="button"/g)].map((m) => m[1])
        for (const text of [url, "berta", "@berta", `claude mcp add --transport http berta ${url}`, "/mcp"]) {
            expect(boxes).toContain(text)
        }
        // no box inside a paragraph (the browser would close the paragraph early)
        expect(html).not.toMatch(/<p>(?:(?!<\/p>)[\s\S])*<div class="snippet">/)
        expect(html).not.toMatch(/\{box:/)
        expect(html).toContain(`src="${asset("/copy.js")}"`)
    }
    expect((await app.request("/copy.js")).status).toBe(200)
})

test("the assistant section starts with a button that opens Claude's connector dialog filled in", async () => {
    const href = "https://claude.ai/customize/connectors?modal=add-custom-connector&amp;connectorName=berta&amp;connectorUrl=https%3A%2F%2Fberta.co%2Fmcp"
    for (const [lang, label] of [["en", "Connect Claude"], ["he", "חיבור ל-Claude"], ["es", "Conectar Claude"], ["pt", "Conectar Claude"]] as const) {
        const html = await (await app.request(`/${lang}/guide`)).text()
        const row = /<div class="connect-row">[\s\S]*?<\/div>/.exec(html)![0]
        expect(row).toContain(`href="${href}" target="_blank" rel="noopener"`)
        expect(row).toContain(`src="${asset("/icon/claude.svg")}"`)
        expect(row).toContain(label)
        expect(html.indexOf(row)).toBeGreaterThan(html.indexOf('<h2 id="mcp">'))
        expect(html).not.toContain("{connect}")
    }
})

test("the assistant section animates connecting, both ways of pairing and scheduling from Claude Code, in the page's language", async () => {
    for (const [lang, labels] of [["en", ["Click Allow", "Ask for a pairing code", "Ask for a QR code", "Now become the favorite child"]], ["he", ["לוחצים על Allow", "מבקשים קוד צימוד", "מבקשים קוד QR", "ועכשיו הופכים לילד המועדף"]], ["es", ["Presiona Allow", "Pide un código de vinculación", "Pide un código QR", "Ahora conquista a mamá"]], ["pt", ["Clique em Allow", "Peça um código de conexão", "Peça um código QR", "Agora vire o filho preferido"]]] as const) {
        const html = await (await app.request(`/${lang}/guide`)).text()
        expect(html.match(/<figure class="an">/g)).toHaveLength(4)
        for (const label of labels) expect(html).toContain(`<li>${label}</li>`)
        expect(html).toContain(`href="${asset("/animation.css")}"`)
        expect(html).toContain(`src="${asset("/animation.js")}"`)
    }
})
