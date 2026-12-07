// Who gets the session recorder on the dashboard: never Europe, an unknown country or a browser that opted out.
import { afterEach, beforeEach, expect, setDefaultTimeout, test } from "bun:test"
import { config } from "../config"
import app from "./app"
import { setRecording } from "./recording"
import { cookieFor, makeUser } from "./test-util"

setDefaultTimeout(60_000)

const CHROME = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36"

beforeEach(() => setRecording(true))
afterEach(() => setRecording(false))

const envOf = async (headers: Record<string, string> = {}) => {
    const u = await makeUser()
    const res = await app.request("http://localhost/en/dash", {
        headers: { cookie: cookieFor(u.user_id), "cf-connecting-ip": "203.0.113.7", "cf-ipcountry": "IN", "user-agent": CHROME, ...headers },
    })
    const boot = /<script id="boot" type="application\/json">([\s\S]*?)<\/script>/.exec(await res.text())!
    return { env: JSON.parse(boot[1]!).env, res }
}

test("a dashboard outside Europe is told to record, with the public project token and the recorder's own file", async () => {
    const { env } = await envOf()
    expect(env.recording).toEqual({ token: config.posthog.token, host: config.posthog.host, script: expect.stringContaining("/build/record.js") })
})

test("no recording in the EU, the EEA, the UK, Switzerland or an unknown country", async () => {
    for (const country of ["DE", "NO", "GB", "CH", "XX", "T1", ""]) {
        expect((await envOf({ "cf-ipcountry": country })).env.recording).toBeNull()
    }
})

test("no recording with Global Privacy Control, or for an automated browser", async () => {
    expect((await envOf({ "sec-gpc": "1" })).env.recording).toBeNull()
    expect((await envOf({ "user-agent": "Mozilla/5.0 HeadlessChrome/130.0" })).env.recording).toBeNull()
})

test("no recording unless switched on (production, or a test)", async () => {
    setRecording(false)
    expect((await envOf()).env.recording).toBeNull()
})

test("the dashboard may talk to PostHog, and loads no script from it", async () => {
    const csp = (await envOf()).res.headers.get("content-security-policy")!
    const directive = (name: string) => csp.split(";").map((d) => d.trim()).find((d) => d.startsWith(`${name} `))!
    expect(directive("connect-src")).toContain(config.posthog.host)
    expect(directive("connect-src")).toContain("https://eu-assets.i.posthog.com")
    expect(directive("script-src")).toBe("script-src 'self'")
})

test("the privacy policy says what is recorded, what is hidden, and where it is not done", async () => {
    const html = await (await app.request("/en/privacy")).text()
    for (const part of ["recording of how you use the dashboard", "hidden in your browser before anything is sent", "European Economic Area, the United Kingdom or Switzerland"]) {
        expect(html).toContain(part)
    }
})
