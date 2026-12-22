import { expect, test } from "bun:test"
import { BLOG_DESCRIPTION_MAX } from "../limits"
import { fixtureRevision } from "./fixture"
import { BlogError, blogJsonSchema, parseRevision } from "./schema"

const problems = (content: unknown): string => {
    try {
        parseRevision(content)
        return ""
    } catch (e) {
        expect(e).toBeInstanceOf(BlogError)
        return (e as BlogError).message
    }
}
const withBlock = (block: object) => ({ ...fixtureRevision(), text: { ...fixtureRevision().text, he: { title: "t", description: "d", blocks: [block] } } })

test("a valid post is accepted", () => expect(parseRevision(fixtureRevision())).toEqual(fixtureRevision()))

test("unknown blocks, extra fields, unsafe links and unknown variables are refused", () => {
    for (const block of [
        { type: "html", html: "<x>" },
        { type: "paragraph", text: "x", onclick: "y" },
        { type: "paragraph", text: [{ var: "secret" }] },
        { type: "paragraph", text: [{ b: "x", href: "/a" }] },
        { type: "button", href: "javascript:alert(1)", text: "x" },
        { type: "button", href: "//evil.example", text: "x" },
        { type: "button", href: "/\\evil.example", text: "x" },
        { type: "paragraph", text: [{ href: "data:text/html,x", text: "x" }] },
        { type: "image", src: "https://evil.example/a.png", width: 1, height: 1, alt: "a" },
    ])
        expect(problems(withBlock(block))).toStartWith("text.he.blocks.0")
})

test("English is required, other languages may be left out, and descriptions are short", () => {
    const { en, ...others } = fixtureRevision().text
    expect(problems({ ...fixtureRevision(), text: others })).toStartWith("text.en")
    const { he, ...noHebrew } = fixtureRevision().text
    expect(Object.keys(parseRevision({ ...fixtureRevision(), text: noHebrew }).text)).not.toContain("he")
    const long = { ...fixtureRevision().text, en: { ...fixtureRevision().text.en, description: "x".repeat(BLOG_DESCRIPTION_MAX + 1) } }
    expect(problems({ ...fixtureRevision(), text: long })).toStartWith("text.en.description")
})

// A new language is published before its release: the running app ignores it instead of dropping the post.
test("a language the app does not know is ignored", () => {
    const base = fixtureRevision()
    const content = { ...base, text: { ...base.text, fr: base.text.en }, walkthroughs: { tour: { ...base.walkthroughs.tour, fr: base.walkthroughs.tour!.en } } }
    expect(parseRevision(content)).toEqual(base)
})

test("a table row is as long as the head", () => {
    expect(problems(withBlock({ type: "table", head: ["a", "b"], rows: [["1", "2", "3"]] }))).toBe("he, block 1: a table row is not as long as the head")
})

test("a shot names a walkthrough and a step that exist in that language", () => {
    expect(problems(withBlock({ type: "slideshow", walkthrough: "nope" }))).toBe('he, block 1: no walkthrough "nope"')
    expect(problems(withBlock({ type: "slideshow", walkthrough: "constructor" }))).toBe('he, block 1: no walkthrough "constructor"')
    const r = fixtureRevision({ blocks: [{ type: "shot", walkthrough: "tour", step: "first" }] })
    r.walkthroughs.tour!.es!.slides[0]!.id = "other"
    expect(problems(r)).toBe('es, block 1: the walkthrough "tour" has no step "first"')
})

test("docs/blog-post.schema.json is up to date (bun scripts/blog-schema.ts)", async () => {
    expect(await Bun.file(`${import.meta.dir}/../../docs/blog-post.schema.json`).json()).toEqual(JSON.parse(JSON.stringify(blogJsonSchema())))
})
