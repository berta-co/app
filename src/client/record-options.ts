// The recorder's settings: it sends layout, clicks and scrolling, and nothing that anyone wrote. Everything is masked in
// the browser, before it is sent.
import type { PostHogConfig } from "posthog-js/dist/module.no-external"

/** Attributes that only describe how the page looks. Any other (titles, labels, links, values, `data-*`) is hidden. */
const LAYOUT_ATTRIBUTES = new Set(
    ("class id style type role dir lang rel disabled checked selected open hidden readonly required multiple tabindex colspan rowspan " +
        "width height size rows cols viewBox xmlns d x y x1 y1 x2 y2 cx cy r rx ry points transform fill stroke stroke-width stroke-linecap stroke-linejoin " +
        "aria-hidden aria-selected aria-expanded aria-disabled aria-current aria-pressed " +
        // The recorder's own: the inlined stylesheet and the size of what it replaced by an empty box.
        "_cssText rr_width rr_height").split(" "),
)

export const maskAttribute = (name: string, value: string): string => (LAYOUT_ATTRIBUTES.has(name) ? value : "*")

export const recordOptions = (api_host: string): Partial<PostHogConfig> => ({
    api_host,
    // No cookie and no local or session storage: a new anonymous id on every page load (docs/cookies.md).
    persistence: "memory",
    person_profiles: "never",
    autocapture: false,
    rageclick: false,
    capture_pageview: false,
    capture_pageleave: false,
    capture_heatmaps: false,
    capture_dead_clicks: false,
    capture_exceptions: false,
    capture_performance: false,
    enable_recording_console_log: false,
    save_referrer: false,
    save_campaign_params: false,
    disable_surveys: true,
    disable_product_tours: true,
    disable_conversations: true,
    disable_web_experiments: true,
    advanced_disable_feature_flags: true,
    // The recorder is part of our own bundle: no script is loaded from PostHog.
    disable_external_dependency_loading: true,
    before_send: (event) => (event?.event === "$snapshot" ? event : null),
    session_recording: {
        maskAllInputs: true,
        maskTextSelector: "*",
        maskAttributeFn: maskAttribute,
        // Replaced by empty boxes. `.qr` is the pairing code, which links a WhatsApp account: it must never be recorded.
        blockSelector: "img, iframe, canvas, video, .qr",
        recordHeaders: false,
        recordBody: false,
    },
})
