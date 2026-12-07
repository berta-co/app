import { expect, test } from "bun:test";
import { timezoneSchema } from "./api";

test("timezoneSchema rejects offsets, abbreviations and junk", () => {
    for (const bad of ["", "Mars/Base", "UTC+2", "+05:00", "-0300", "EST", "a".repeat(10_000), 123, undefined]) {
        expect(timezoneSchema.safeParse(bad).success).toBe(false);
    }
});

test("timezoneSchema accepts IANA names and returns the canonical spelling", () => {
    expect(timezoneSchema.parse("Asia/Jerusalem")).toBe("Asia/Jerusalem");
    expect(timezoneSchema.parse(" asia/jerusalem ")).toBe("Asia/Jerusalem");
    expect(timezoneSchema.parse("utc")).toBe("UTC");
});
