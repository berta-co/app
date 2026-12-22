// One store per dashboard data type (the names in src/store-names.ts), each seeded from the state embedded in the page (src/boot.ts)
// and loading its own endpoint when invalidated. Response types are inferred from the server routes.
import type { InferResponseType } from "hono/client"
import type { Lang } from "../i18n"
import type { StoreName } from "../store-names"
import { api, dashApi, unwrap } from "./api"
import { createStore } from "./store"

type Ok<F extends (...a: never[]) => unknown> = Exclude<InferResponseType<F, 200>, { error: unknown }>

export type Env = {
    lang: Lang
    wsUrl: string
    firebase: { apiKey: string; authDomain: string; projectId: string; messagingSenderId: string; appId: string; vapidKey: string }
    dodoMode: string
    mcpUrl: string
    packs: { sku: string; credits: number; priceUsd: number }[]
    addons: { sku: string; resource: "contacts" | "groups" | "templates" | "schedules" | "devices" | "daily_messages"; amount: number }[]
    addonPriceUsd: number
    lowCredits: number
    /** No time zone was ever set: send the browser's. */
    detectTimezone: boolean
    /** Record this visit (src/recording.ts): the public PostHog project and the recorder's file; null = record nothing. */
    recording: { token: string; host: string; script: string } | null
    /** Versioned URLs (src/assets.ts) of the files the dashboard loads itself, outside the bundle. */
    assets: { logo: string; qrcode: string; firebaseSdk: string; claude: string; openai: string; gemini: string; /** Each greeting design's picture. */ greetings: Record<string, string> }
}

/** What `GET /dash` embeds: the initial value of every store, plus the page's environment. */
export type Boot = {
    me: Ok<typeof api.timezone.$get>
    devices: Ok<typeof api.devices.$get>
    apps: Ok<typeof dashApi.apps.$get>
    contacts: Ok<typeof api.contacts.$get>
    groups: Ok<typeof api.groups.$get>
    templates: Ok<typeof api.templates.$get>
    schedules: Ok<typeof api.schedules.$get>
    group_schedules: Ok<(typeof api)["group-schedules"]["$get"]>
    credits: Ok<typeof dashApi.credits.$get>
    credit_packs: Ok<typeof dashApi["credit-packs"]["$get"]>
    limits: Ok<typeof dashApi.limits.$get>
    onboarding: Ok<typeof dashApi.onboarding.$get>
    env: Env
}

/**
 * A schedule as the dashboard lists it: a contact's or a group's, told apart by `kind`, with a `key` unique across both
 * and `to`, the name of who receives it.
 */
export type Schedule =
    | (Boot["schedules"][number] & { kind: "contact"; key: string; to: string })
    | (Boot["group_schedules"][number] & { kind: "group"; key: string; to: string })

export const listed = (contacts: Boot["schedules"], groups: Boot["group_schedules"]): Schedule[] => [
    ...contacts.map((s) => ({ ...s, kind: "contact" as const, key: `c${s.schedule_id}`, to: s.contact_name })),
    ...groups.map((s) => ({ ...s, kind: "group" as const, key: `g${s.group_schedule_id}`, to: s.group_name })),
]

export const makeStores = (boot: Boot) => ({
    me: createStore(async () => unwrap(await api.timezone.$get()), { seed: boot.me }),
    devices: createStore(async () => unwrap(await api.devices.$get()), { seed: boot.devices }),
    apps: createStore(async () => unwrap(await dashApi.apps.$get()), { seed: boot.apps }),
    contacts: createStore(async () => unwrap(await api.contacts.$get()), { seed: boot.contacts }),
    groups: createStore(async () => unwrap(await api.groups.$get()), { seed: boot.groups }),
    templates: createStore(async () => unwrap(await api.templates.$get()), { seed: boot.templates }),
    // Contacts' and groups' schedules, as one list.
    schedules: createStore(async () => listed(...(await Promise.all([api.schedules.$get().then((r) => unwrap(r)), api["group-schedules"].$get().then((r) => unwrap(r))]))), { seed: listed(boot.schedules, boot.group_schedules) }),
    credits: createStore(async () => unwrap(await dashApi.credits.$get()), { seed: boot.credits }),
    credit_packs: createStore(async () => unwrap(await dashApi["credit-packs"].$get()), { seed: boot.credit_packs }),
    limits: createStore(async () => unwrap(await dashApi.limits.$get()), { seed: boot.limits }),
    onboarding: createStore(async () => unwrap(await dashApi.onboarding.$get()), { seed: boot.onboarding }),
})
export type Stores = ReturnType<typeof makeStores>

// Compile-time: exactly one store per name in STORE_NAMES.
const _every: Record<StoreName, unknown> = {} as Stores
void _every

export let stores: Stores

/** Creates the stores from the embedded state; call once before rendering. */
export function initStores(boot: Boot): Stores {
    return (stores = makeStores(boot))
}
