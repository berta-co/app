import { expect, test } from "bun:test"
import { daysLeft } from "./runway"

test("daysLeft: balance over the 30-day pace", () => {
    expect(daysLeft(30, 30)).toBe(30) // 1 a day
    expect(daysLeft(10, 60)).toBe(5) // 2 a day
    expect(daysLeft(100, 0)).toBeNull() // nothing sent: no estimate
    expect(daysLeft(0, 0)).toBe(0)
    expect(daysLeft(-2, 10)).toBe(0)
})
