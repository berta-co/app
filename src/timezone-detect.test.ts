import { expect, setDefaultTimeout, test } from "bun:test"
import { seedSchedule } from "./test-seed"
import app from "./app"
import { setTimezone, timezoneSchema } from "./api"
import { detectTimezone as detectInBrowser } from "./client/detect-timezone"
import { setPushSpy } from "./push"
import { cookieFor, makeUser, timezoneOf } from "./test-util"

setDefaultTimeout(60_000)

const detect = (user_id: number, timezone: unknown) =>
    app.request("/dash/timezone", { method: "POST", headers: { cookie: cookieFor(user_id), "content-type": "application/json" }, body: JSON.stringify({ timezone }) })

const bootEnv = async (user_id: number) => {
    const html = await (await app.request("/en/dash", { headers: { cookie: cookieFor(user_id) } })).text()
    return JSON.parse(html.match(/<script id="boot" type="application\/json">(.*?)<\/script>/s)![1]!).env
}

test("a new user gets the browser's time zone, and open dashboards are told", async () => {
    const u = await makeUser()
    const pings: [number, string[]][] = []
    setPushSpy((id, stores) => pings.push([id, stores]))
    try {
        const res = await detect(u.user_id, "Asia/Jerusalem")
        expect(await res.json()).toEqual({ timezone: "Asia/Jerusalem" })
    } finally {
        setPushSpy(null)
    }
    expect(await timezoneOf(u.user_id)).toBe("Asia/Jerusalem")
    expect(pings).toContainEqual([u.user_id, ["me"]])
})

test("a zone the user chose is never replaced, even UTC", async () => {
    const u = await makeUser()
    await setTimezone(u.user_id, { timezone: "UTC" })
    expect(await (await detect(u.user_id, "Asia/Jerusalem")).json()).toEqual({ timezone: "UTC" })
})

test("only the first detection counts (travel does not move schedules)", async () => {
    const u = await makeUser()
    await detect(u.user_id, "Asia/Jerusalem")
    await detect(u.user_id, "America/New_York")
    expect(await timezoneOf(u.user_id)).toBe("Asia/Jerusalem")
})

test("detection leaves a user who already has schedules alone", async () => {
    const s = await seedSchedule()
    await detect(s.user_id, "Asia/Jerusalem")
    expect(await timezoneOf(s.user_id)).toBe("UTC")
})

test("an invalid zone is refused and a later detection still works", async () => {
    const u = await makeUser()
    expect((await detect(u.user_id, "Mars/Base")).status).toBe(400)
    await detect(u.user_id, "Europe/Paris")
    expect(await timezoneOf(u.user_id)).toBe("Europe/Paris")
})

test("the dashboard asks for detection only until a zone is set", async () => {
    const u = await makeUser()
    expect((await bootEnv(u.user_id)).detectTimezone).toBe(true)
    await detect(u.user_id, "Asia/Jerusalem")
    expect((await bootEnv(u.user_id)).detectTimezone).toBe(false)
})

test("older IANA names that browsers still report are accepted", () => {
    for (const zone of ["Asia/Calcutta", "Europe/Kiev", "Asia/Saigon", "America/Buenos_Aires"]) {
        expect(timezoneSchema.safeParse(zone).success).toBe(true)
    }
})

test("the browser sends its zone only when asked", async () => {
    const calls: string[] = []
    const post = async (timezone: string) => void calls.push(timezone)
    await detectInBrowser(false, post, "Asia/Jerusalem")
    expect(calls).toEqual([])
    await detectInBrowser(true, post, "Asia/Jerusalem")
    expect(calls).toEqual(["Asia/Jerusalem"])
})

test("a failed detection in the browser is ignored", async () => {
    await detectInBrowser(true, async () => Promise.reject(new Error("offline")), "Asia/Jerusalem")
})
