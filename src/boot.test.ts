import { expect, test } from "bun:test"
import { bootJson } from "./boot"

test("bootJson never emits a literal < > & or a line separator, and round-trips", () => {
    const value = { a: "</script><!--", b: "x & y > z", c: "line para ", d: ["é", 1, null, true] }
    const out = bootJson(value)
    for (const ch of ["<", ">", "&", " ", " "]) expect(out.includes(ch)).toBe(false)
    expect(JSON.parse(out)).toEqual(value)
})

test("bootJson of plain data is plain JSON", () => {
    expect(bootJson({ n: 1 })).toBe('{"n":1}')
})
