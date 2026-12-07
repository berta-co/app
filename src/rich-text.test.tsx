import { expect, test } from "bun:test"
import { FREE_CREDITS, RUN_LATE_MS } from "./limits"
import { captionText, plainText, RichText, type Text } from "./rich-text"

const draw = (text: Text) => String(<RichText text={text} />)

test("marks are drawn and strings are only ever text", () => {
    expect(draw(["a ", { b: "bold" }, { code: ["x ", { b: "y" }] }, { ltr: "+972" }, { var: "free_credits" }])).toBe(
        `a <b>bold</b><code>x <b>y</b></code><bdi dir="ltr">+972</bdi>${FREE_CREDITS}`,
    )
    expect(draw("<script>alert(1)</script> {{first_name}}")).toBe("&lt;script&gt;alert(1)&lt;/script&gt; {{first_name}}")
})

test("only links leaving the site open a new tab", () => {
    expect(draw([{ href: "https://skedit.io/", text: "out" }])).toBe('<a href="https://skedit.io/" target="_blank" rel="noopener">out</a>')
    for (const href of ["/en/dash", "#a", "mailto:a@b.co", "https://berta.co/en", "https://berta.co"]) expect(draw([{ href, text: "in" }])).toBe(`<a href="${href}">in</a>`)
    expect(draw([{ href: "https://berta.co.evil.example/", text: "x" }])).toContain('target="_blank"')
})

test("a recorded caption becomes marks; other markup stays text", () => {
    expect(captionText("plain")).toBe("plain")
    expect(captionText('In <b>Scheduling</b> paste <code>a &amp; b</code> <b dir="ltr">@berta</b>.')).toEqual([
        "In ", { b: "Scheduling" }, " paste ", { code: "a & b" }, " ", { b: [{ ltr: "@berta" }] }, ".",
    ])
    expect(captionText('<img src=x onerror=1> <b>ok</b>')).toEqual(["<img src=x onerror=1> ", { b: "ok" }])
    expect(draw(captionText("<i>no</i>"))).toBe("&lt;i&gt;no&lt;/i&gt;")
})

test("a message is late after the sender's own limit", () => expect(draw([{ var: "stale_hours" }])).toBe(String(RUN_LATE_MS / 3600_000)))

test("plain text drops the marks", () => expect(plainText(["a ", { b: "b" }, { href: "/x", text: [" c ", { var: "free_credits" }] }])).toBe(`a b c ${FREE_CREDITS}`))
