import { Glob } from "bun"
import { expect, test } from "bun:test"
import { LANGS } from "../src/i18n/langs"
import { localize, outFolder, type Strings } from "./localize"
import type { Script } from "./run"

const script: Script = {
    id: "x",
    title: "Title",
    steps: [
        { id: "a", caption: "One", url: "/{lang}/dash", before: [{ action: "type", el: "input", value: "Dana" }], targets: [{ el: "input", type: "My phone" }] },
        { id: "b", caption: "Two", action: "type", el: "input", value: "+972501234567" },
    ],
}
const words: Strings = { text: { Dana: "דנה", "My phone": "הטלפון שלי" }, scripts: { x: { title: "כותרת", captions: { a: "אחת", b: "שתיים" } } } }

test("a script in another language: titles, captions, typed text and the dashboard's URL", () => {
    const out = localize(script, "he", words)
    expect(out.title).toBe("כותרת")
    expect(out.lang).toBe("he")
    expect(out.steps.map((s) => s.caption)).toEqual(["אחת", "שתיים"])
    expect(out.steps[0]).toMatchObject({ url: "/he/dash", before: [{ value: "דנה" }], targets: [{ el: "input", type: "הטלפון שלי" }] })
    expect(out.steps[1]!.value).toBe("+972501234567")
    expect(script.steps[0]!.caption).toBe("One") // the input is not changed
})

test("a language can use a sample phone number of its own market, everywhere in the script", () => {
    const out = localize({ ...script, device: "972501234567" } as Script, "he", { ...words, phone: "525512345678" })
    expect([out.steps[1]!.value, (out as { device?: string }).device]).toEqual(["+525512345678", "525512345678"])
})

test("English needs no words file", () => {
    const out = localize(script, "en")
    expect([out.title, out.steps[0]!.url, out.lang]).toEqual(["Title", "/en/dash", "en"])
})

test("a missing or unused caption, or missing typed text, stops the run", () => {
    const captions = (c: Record<string, string>): Strings => ({ ...words, scripts: { x: { title: "t", captions: c } } })
    expect(() => localize(script, "he", captions({ a: "אחת" }))).toThrow('no caption for step "b"')
    expect(() => localize(script, "he", captions({ a: "1", b: "2", c: "3" }))).toThrow('unknown step "c"')
    expect(() => localize(script, "he", { ...words, text: { Dana: "דנה" } })).toThrow('no text for "My phone"')
    expect(() => localize(script, "he", { ...words, scripts: {} })).toThrow('no words for the script "x"')
    expect(() => localize(script, "he")).toThrow()
})

test("the text typed on a hand-taken screenshot stays as it is in the picture", () => {
    const shot: Script = { id: "x", title: "T", steps: [{ id: "a", caption: "c", screenshot: "p.png", targets: [{ name: "Name", type: "berta" }] }] }
    const out = localize(shot, "he", { text: {}, scripts: { x: { title: "t", captions: { a: "כ" } } } })
    expect(out.steps[0]!.targets).toEqual([{ name: "Name", type: "berta" }])
})

test("each language has its own folder, English keeps the original", () => {
    expect(outFolder({ id: "schedule" }, "en")).toBe("public/walkthrough/schedule")
    expect(outFolder({ id: "schedule" }, "he")).toBe("public/walkthrough/he/schedule")
    expect(outFolder({ id: "chatgpt", out: "public/tutorial/chatgpt" }, "he")).toBe("public/tutorial/he/chatgpt")
})

test("every script has all its words in every language", async () => {
    const scripts = [...new Glob("*.yml").scanSync(`${import.meta.dir}/scripts`)]
    for (const lang of LANGS) {
        const strings = lang === "en" ? undefined : (Bun.YAML.parse(await Bun.file(`${import.meta.dir}/i18n/${lang}.yml`).text()) as Strings)
        for (const f of scripts) {
            const s = Bun.YAML.parse(await Bun.file(`${import.meta.dir}/scripts/${f}`).text()) as Script
            expect(() => localize(s, lang, strings)).not.toThrow()
        }
        if (strings) expect(Object.keys(strings.scripts).sort()).toEqual(scripts.map((f) => f.replace(/\.yml$/, "")).sort())
    }
})
