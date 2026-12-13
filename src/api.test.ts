import { expect, test } from "bun:test";
import { ZodError } from "zod";
import { addContact, getTimezone, setTimezone } from "./api";
import { makeUser, timezoneOf } from "./test-util";

test("setTimezone accepts IANA names and trims", async () => {
    const u = await makeUser();
    expect(await setTimezone(u.user_id, { timezone: "Asia/Jerusalem" })).toEqual({ timezone: "Asia/Jerusalem" });
    expect(await getTimezone(u.user_id)).toEqual({ timezone: "Asia/Jerusalem" });
    await setTimezone(u.user_id, { timezone: " America/New_York " });
    expect(await timezoneOf(u.user_id)).toBe("America/New_York");
});

test("setTimezone rejects invalid input and leaves the DB unchanged", async () => {
    const u = await makeUser();
    for (const bad of [{ timezone: "" }, { timezone: "Mars/Base" }, { timezone: "UTC+2" }, { timezone: "+05:00" }, { timezone: "-0300" }, { timezone: "EST" }, { timezone: 123 }, {}, undefined, { timezone: "a".repeat(10_000) }]) {
        await expect(setTimezone(u.user_id, bad)).rejects.toBeInstanceOf(ZodError);
        expect(await timezoneOf(u.user_id)).toBe("UTC");
    }
});

test("setTimezone only affects the given user", async () => {
    const a = await makeUser();
    const b = await makeUser();
    await setTimezone(a.user_id, { timezone: "Asia/Tokyo" });
    expect(await timezoneOf(b.user_id)).toBe("UTC");
});

test("setTimezone for an unknown user throws", async () => {
    await expect(setTimezone(999_999_999, { timezone: "UTC" })).rejects.toThrow("user not found");
});

test("setTimezone canonicalizes case", async () => {
    const u = await makeUser();
    expect(await setTimezone(u.user_id, { timezone: "asia/jerusalem" })).toEqual({ timezone: "Asia/Jerusalem" });
    expect(await timezoneOf(u.user_id)).toBe("Asia/Jerusalem");
});

test("a user with no device can add a contact", async () => {
    const { user_id } = await makeUser();
    const c = await addContact(user_id, { first_name: "Dana", phone: "+972541234567" });
    expect(c.first_name).toBe("Dana");
});
