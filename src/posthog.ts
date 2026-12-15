// Server-side analytics (PostHog Cloud EU, cookieless): page views of the public pages, sign-in clicks and signups. No browser
// script and no cookie: PostHog hashes the IP address, User-Agent and host with a daily salt into the visitor id, then drops
// the first two. Never anything about an account. Fire-and-forget: nothing here throws, blocks or changes a response. Without
// a project token (config.posthog.token) or outside production, nothing is sent unless a fetch is injected with setPostHog.
import type { Context } from "hono"
import { getCookie } from "hono/cookie"
import { config } from "../config"
import { reportError } from "./discord"
import { LANG_COOKIE, isLang, pickLang } from "./i18n/langs"
import { POSTHOG_TIMEOUT_MS, POSTHOG_VALUE_MAX } from "./limits"
import { SITE_ORIGIN } from "./origin"
import { getSession } from "./session"
import { visitorOf } from "./visitor"

export type AnalyticsEvent = "$pageview" | "signin_click" | "signup" | "onboarding_step" | "onboarding_done" | "onboarding_answer"

const UTM = ["utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content"]
const MOBILE = /Mobi|Android|iPhone|iPad/

let injected: { fetch: typeof fetch; token: string } | null = null

/** Test hook: inject a fetch and a token (null restores the default). */
export function setPostHog(f: typeof fetch | null, token = "phc_test"): void {
    injected = f && { fetch: f, token }
}

const cut = (value: string) => value.slice(0, POSTHOG_VALUE_MAX)

/** The referring page without its query and fragment, which can hold anything. */
function referrer(header: string | undefined) {
    const url = header ? URL.parse(header) : null
    if (!url?.hostname) return { $referrer: "$direct", $referring_domain: "$direct" }
    // Not `url.origin`: it is "null" for the android-app: referrers of links opened in Android apps.
    return { $referrer: cut(`${url.protocol}//${url.host}${url.pathname}`), $referring_domain: cut(url.hostname) }
}

/** Sends one event about the visitor who made this request. Bots, prefetches and unknown addresses are not counted. */
export function track(c: Context, event: AnalyticsEvent, extra: Record<string, string | boolean> = {}): void {
    try {
        const send = injected?.fetch ?? (process.env.NODE_ENV === "production" ? fetch : null)
        const token = injected ? injected.token : config.posthog.token
        const visitor = visitorOf(c)
        if (!send || !token || !visitor) return
        const { ip, agent } = visitor

        const url = new URL(c.req.url)
        const utm = Object.fromEntries(UTM.flatMap((name) => {
            const value = url.searchParams.get(name)
            return value ? [[name, cut(value)]] : []
        }))
        const query = new URLSearchParams(utm).toString()
        const prefix = url.pathname.split("/")[1]
        const properties = {
            $cookieless_mode: true,
            $process_person_profile: false,
            $ip: ip,
            $raw_user_agent: agent,
            $host: new URL(SITE_ORIGIN).host,
            $current_url: `${SITE_ORIGIN}${url.pathname}${query && `?${query}`}`,
            $pathname: url.pathname,
            ...referrer(c.req.header("referer")),
            ...utm,
            $device_type: MOBILE.test(agent) ? "Mobile" : "Desktop",
            lang: isLang(prefix) ? prefix : pickLang(getCookie(c, LANG_COOKIE), c.req.header("accept-language")),
            logged_in: getSession(c) !== null,
            ...extra,
        }
        const failed = (err: unknown) => reportError("posthog", err)
        void send(`${config.posthog.host}/i/v0/e/`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ api_key: token, event, distinct_id: "$posthog_cookieless", timestamp: new Date().toISOString(), properties }),
            signal: AbortSignal.timeout(POSTHOG_TIMEOUT_MS),
        }).then((res) => { if (!res.ok) failed(new Error(`HTTP ${res.status}`)) }, failed)
    } catch (err) {
        reportError("posthog", err)
    }
}
