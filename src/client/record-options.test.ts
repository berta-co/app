// What the session recorder may send: layout and clicks. Everything the user or their contacts wrote stays in the browser.
import { expect, test } from "bun:test"
import { maskAttribute, recordOptions } from "./record-options"

const options = recordOptions("https://eu.i.posthog.com")

test("attributes are hidden unless they only describe the layout", () => {
    for (const name of ["rr_width", "rr_height", "_cssText", "class", "id", "type", "role", "d", "viewBox", "width", "height", "fill", "stroke", "stroke-width", "dir", "lang", "disabled", "open", "rel", "style"]) {
        expect(maskAttribute(name, "card")).toBe("card")
    }
    for (const name of ["title", "aria-label", "alt", "value", "placeholder", "href", "src", "data-phone", "name", "content", "label", "action", "something-new"]) {
        expect(maskAttribute(name, "Dana +972 50")).toBe("*")
    }
})

test("all text and inputs are masked, and pictures and the pairing QR code are not recorded at all", () => {
    const recording = options.session_recording!
    expect(recording.maskTextSelector).toBe("*")
    expect(recording.maskAllInputs).toBe(true)
    expect(recording.maskAttributeFn).toBe(maskAttribute)
    for (const part of ["img", "iframe", "canvas", "video", ".qr"]) expect(recording.blockSelector!.split(", ")).toContain(part)
    expect([recording.recordHeaders, recording.recordBody]).toEqual([false, false])
})

test("nothing is stored in the browser and nothing but the recording is sent", () => {
    expect(options).toMatchObject({
        api_host: "https://eu.i.posthog.com", persistence: "memory", person_profiles: "never", autocapture: false, capture_pageview: false,
        capture_pageleave: false, capture_heatmaps: false, capture_dead_clicks: false, capture_exceptions: false, capture_performance: false,
        enable_recording_console_log: false, disable_surveys: true, disable_external_dependency_loading: true, save_referrer: false, save_campaign_params: false,
    })
    const filter = options.before_send as (e: { event: string } | null) => unknown
    expect(filter({ event: "$snapshot" })).toEqual({ event: "$snapshot" })
    for (const event of ["$pageview", "$identify", "$autocapture", "$exception"]) expect(filter({ event })).toBeNull()
    expect(filter(null)).toBeNull()
})
