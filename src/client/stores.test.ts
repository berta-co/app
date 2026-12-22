import { expect, test } from "bun:test"
import { STORE_NAMES } from "../store-names"
import { makeStores, type Boot } from "./stores"

const boot: Boot = {
    me: { timezone: "UTC" },
    devices: [],
    apps: [],
    contacts: [], groups: [],
    templates: [],
    schedules: [], group_schedules: [],
    credits: { balance: 30, granted: 30, low: false, sent_30d: 0, days_left: null, footer: false },
    credit_packs: [],
    limits: { max_contacts: 50, max_groups: 10, bought_groups: 0, max_templates: 5, max_schedules: 50, bought_contacts: 0, bought_templates: 0, bought_schedules: 0, max_devices: 2, bought_devices: 0, max_daily_messages: 50, bought_daily_messages: 0, sent_24h: 0 },
    onboarding: { step: "pair", device_id: null, phone: null, pair_skipped: false },
    env: { lang: "en", wsUrl: "ws://x", firebase: { apiKey: "", authDomain: "", projectId: "", messagingSenderId: "", appId: "", vapidKey: "" }, dodoMode: "test", mcpUrl: "http://x/mcp", packs: [], addons: [], addonPriceUsd: 9.9, lowCredits: 10, detectTimezone: false, recording: null, assets: { logo: "/logo.svg", qrcode: "/qrcode.mjs", firebaseSdk: "/firebase-messaging.js", claude: "/icon/claude.svg", openai: "", gemini: "", greetings: {} } },
}

test("there is exactly one store per store name, each seeded from the boot state", () => {
    const stores = makeStores(boot)
    expect(Object.keys(stores).sort()).toEqual([...STORE_NAMES].sort())
    expect(stores.credits.get()).toEqual({ data: boot.credits, status: "ready", stale: false })
    expect(stores.contacts.get().data).toEqual([])
})

// Compile-time (bun run typecheck): the boot types come from the server routes.
// @ts-expect-error balance must be a number
const _bad: Boot["credits"] = { balance: "30", granted: 30, low: false }
void _bad
