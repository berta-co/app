import { expect, test } from "bun:test"
import { noticeState } from "./live-notice"

const base = { supported: true, configured: true, permission: "default" as NotificationPermission, on: false }

test("never asked → a prompt notice with a button; blocked → a warning without one", () => {
    expect(noticeState(base)).toBe("prompt")
    expect(noticeState({ ...base, permission: "denied" as const })).toBe("blocked")
    expect(noticeState({ ...base, permission: "denied" as const, on: true })).toBe("blocked")
})

test("nothing to say when granted, unsupported or not configured", () => {
    expect(noticeState({ ...base, permission: "granted" as const, on: true })).toBeNull()
    expect(noticeState({ ...base, permission: "granted" as const, on: false })).toBeNull() // the user switched it off on purpose
    expect(noticeState({ ...base, supported: false })).toBeNull()
    expect(noticeState({ ...base, configured: false })).toBeNull()
    expect(noticeState({ ...base, permission: "denied" as const, configured: false })).toBeNull()
})
