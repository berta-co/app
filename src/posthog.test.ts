// The server-side tracker: what one event carries, who is not counted, and that PostHog can never hurt a request.
import { afterEach, beforeEach, expect, test } from "bun:test"
import { Hono } from "hono"
import { POSTHOG_VALUE_MAX } from "./limits"
import { setPostHog, track } from "./posthog"
import { cookieFor } from "./test-util"

const CHROME = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36"
const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148"

let calls: { url: string; body: any }[] = []
const stub = (async (url: string, init: RequestInit) => {
    calls.push({ url, body: JSON.parse(String(init.body)) })
    return new Response("{}")
}) as unknown as typeof fetch

const app = new Hono().get("*", (c) => {
    track(c, "$pageview", c.req.header("x-waitlisted") ? { waitlisted: true } : undefined)
    return c.text("ok")
})
const visit = async (url: string, headers: Record<string, string> = {}) => {
    const res = await app.request(url, { headers: { "cf-connecting-ip": "203.0.113.7", "user-agent": CHROME, ...headers } })
    await new Promise((r) => setTimeout(r, 5))
    return res
}

beforeEach(() => {
    calls = []
    setPostHog(stub)
})
afterEach(() => setPostHog(null))

test("sends the event with PostHog's cookieless properties", async () => {
    await visit("https://berta.co/en/pricing?utm_source=linkedin&utm_campaign=launch&code=secret", { referer: "https://www.google.com/search?q=x#y" })
    expect(calls).toHaveLength(1)
    expect(calls[0]!.url).toBe("https://eu.i.posthog.com/i/v0/e/")
    const { api_key, event, distinct_id, timestamp, properties } = calls[0]!.body
    expect({ api_key, event, distinct_id }).toEqual({ api_key: "phc_test", event: "$pageview", distinct_id: "$posthog_cookieless" })
    expect(new Date(timestamp).toISOString()).toBe(timestamp)
    expect(properties).toEqual({
        $cookieless_mode: true, $process_person_profile: false,
        $ip: "203.0.113.7", $raw_user_agent: CHROME, $host: "berta.co",
        $current_url: "https://berta.co/en/pricing?utm_source=linkedin&utm_campaign=launch",
        $pathname: "/en/pricing",
        $referrer: "https://www.google.com/search", $referring_domain: "www.google.com",
        utm_source: "linkedin", utm_campaign: "launch",
        $device_type: "Desktop", lang: "en", logged_in: false,
    })
})

test("no or malformed referrer is $direct", async () => {
    await visit("https://berta.co/en")
    await visit("https://berta.co/en", { referer: "not a url" })
    expect(calls.map((c) => [c.body.properties.$referrer, c.body.properties.$referring_domain])).toEqual([["$direct", "$direct"], ["$direct", "$direct"]])
})

test("a link opened in an Android app keeps the app as the referrer", async () => {
    await visit("https://berta.co/en", { referer: "android-app://com.linkedin.android/" })
    expect(calls[0]!.body.properties).toMatchObject({ $referrer: "android-app://com.linkedin.android/", $referring_domain: "com.linkedin.android" })
})

test("long values are cut", async () => {
    const long = "a".repeat(5000)
    await visit(`https://berta.co/en?utm_source=${long}`, { referer: `https://example.com/${long}` })
    const p = calls[0]!.body.properties
    expect(p.utm_source).toHaveLength(POSTHOG_VALUE_MAX)
    expect(p.$referrer).toHaveLength(POSTHOG_VALUE_MAX)
    expect(p.$current_url.length).toBeLessThan(POSTHOG_VALUE_MAX + 100)
})

test("mobile, Hebrew, logged in, extra properties", async () => {
    await visit("https://berta.co/he", { "user-agent": IPHONE, cookie: cookieFor(987654), "x-waitlisted": "1" })
    expect(calls[0]!.body.properties).toMatchObject({ $device_type: "Mobile", lang: "he", logged_in: true, waitlisted: true })
    expect(JSON.stringify(calls[0]!.body)).not.toContain("987654")
})

test("a path without a language takes it from the cookie, then Accept-Language", async () => {
    await visit("https://berta.co/login", { "accept-language": "he" })
    await visit("https://berta.co/login", { "accept-language": "he", cookie: "lang=en" })
    expect(calls.map((c) => c.body.properties.lang)).toEqual(["he", "en"])
})

test("bots, prefetches and requests without an IP send nothing", async () => {
    const agents = [
        "",
        "Googlebot/2.1",
        "Mozilla/5.0 (compatible; bingbot/2.0)",
        "curl/8.5",
        "WhatsApp/2.23",
        "facebookexternalhit/1.1",
        "Mozilla/5.0 (X11; Linux x86_64) HeadlessChrome/130.0",
    ]
    for (const agent of agents) await visit("https://berta.co/en", { "user-agent": agent })
    await visit("https://berta.co/en", { "sec-purpose": "prefetch;prerender" })
    await visit("https://berta.co/en", { purpose: "prefetch" })
    await visit("https://berta.co/en", { "cf-connecting-ip": "" })
    expect(calls).toHaveLength(0)
})

test("off without a token or an injected fetch", async () => {
    setPostHog(stub, "")
    await visit("https://berta.co/en")
    setPostHog(null)
    await visit("https://berta.co/en")
    expect(calls).toHaveLength(0)
})

test("a rejecting, failing or hanging fetch never throws or delays", async () => {
    const bad = [
        async () => { throw new Error("boom") },
        async () => new Response("no", { status: 500 }),
        () => new Promise<Response>(() => {}),
        () => { throw new Error("sync") },
    ]
    for (const f of bad) {
        setPostHog(f as unknown as typeof fetch)
        expect((await visit("https://berta.co/en")).status).toBe(200)
    }
})
