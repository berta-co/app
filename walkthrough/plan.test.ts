import { expect, test } from "bun:test"
import { plan } from "./plan"

const arrowOf = (rtl: boolean) => plan([{ box: [0.4, 0.5, 0.1, 0.05], mark: "arrow" }], 1, rtl).find((e) => e.type === "arrow")

test("an arrow comes from the side where reading starts", () => {
    expect(arrowOf(false)).toMatchObject({ from: [0.31, 0.4], to: [0.4, 0.5] })
    expect(arrowOf(true)).toMatchObject({ from: [0.59, 0.4], to: [0.5, 0.5] })
})
