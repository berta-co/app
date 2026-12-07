import { useEffect, useState } from "hono/jsx/dom"
import { api } from "../api"
import { env } from "../env"
import { useReadOnly } from "../read-only"
import { tr } from "../i18n"
import { noticeState } from "../live-notice"
import { LIVE_TOKEN_KEY, registerToken } from "../live"
import { StatusBar } from "./StatusBar"

const supported = () => "Notification" in window
const permission = (): NotificationPermission => (supported() ? Notification.permission : "denied")
const isOn = () => {
    try {
        return localStorage.getItem(LIVE_TOKEN_KEY) !== null
    } catch {
        return false // storage is blocked
    }
}

type Sdk = { getMessaging(app: unknown): unknown; initializeApp(c: unknown): unknown; getToken(m: unknown, o: { vapidKey: string; serviceWorkerRegistration: ServiceWorkerRegistration }): Promise<string>; deleteToken(m: unknown): Promise<boolean> }
/** The vendored Firebase SDK (public/firebase-messaging.js, served as-is) and the service worker registration, loaded only when needed. */
const messaging = async () => {
    const { vapidKey, ...web } = env().firebase
    if (!vapidKey) throw new Error("not-configured")
    const sdk = (await import(env().assets.firebaseSdk)) as Sdk
    const reg = await navigator.serviceWorker.register("/firebase-messaging-sw.js")
    await navigator.serviceWorker.ready
    return { sdk, m: sdk.getMessaging(sdk.initializeApp(web)), reg, vapidKey }
}
const send = (method: "POST" | "DELETE", token: string) => (method === "POST" ? api["push-token"].$post({ json: { token } }) : api["push-token"].$delete({ json: { token } }))

/** Gets this browser's push token and registers it for the signed-in user. */
const register = async () => {
    const { sdk, m, reg, vapidKey } = await messaging()
    await registerToken({
        token: () => sdk.getToken(m, { vapidKey, serviceWorkerRegistration: reg }),
        register: async (token) => (await send("POST", token)).ok,
        keep: (token) => localStorage.setItem(LIVE_TOKEN_KEY, token),
    })
}

const enable = async (say: (t: string) => void) => {
    const t = tr().dash.live
    if (!supported()) return say(t.notSupported)
    if (Notification.permission === "denied") return say(t.blockedInBrowser)
    if ((await Notification.requestPermission()) !== "granted") return
    await register()
}
const disable = async () => {
    const token = localStorage.getItem(LIVE_TOKEN_KEY)
    localStorage.removeItem(LIVE_TOKEN_KEY)
    if (token) await send("DELETE", token).catch(() => {})
    try {
        const { sdk, m } = await messaging()
        await sdk.deleteToken(m)
    } catch {}
}

/**
 * The top row (the "Live updates" toggle after `menu`), the status dock, and the notice that explains live updates before the browser is ever asked.
 * `children` go between the top row and the rest.
 */
export function LiveControls({ menu, children }: { menu: unknown; children?: unknown }) {
    const t = tr().dash.live
    const [, bump] = useState(0)
    const [busy, setBusy] = useState(false)
    const [failure, setFailure] = useState<string | null>(null)
    const readOnly = useReadOnly()
    const rerender = () => bump((n) => n + 1)

    useEffect(() => {
        navigator.permissions?.query({ name: "notifications" as PermissionName }).then((p) => (p.onchange = rerender)).catch(() => {})
        // Already allowed earlier: register again quietly, so this browser gets the signed-in user's updates.
        if (isOn() && permission() === "granted") register().catch(() => {})
    }, [])

    const toggle = async () => {
        setBusy(true)
        setFailure(null)
        try {
            await (isOn() ? disable() : enable(setFailure))
        } catch (e) {
            console.error("live updates:", e)
            setFailure((e as Error).message === "not-configured" ? t.notSetUp : t.failed)
        }
        setBusy(false)
    }

    const on = isOn()
    const state = noticeState({ supported: supported(), configured: Boolean(env().firebase.vapidKey), permission: permission(), on })
    return (
        <>
            <header class="dash-menu">
                {menu}
                {"serviceWorker" in navigator && (
                    <button type="button" id="live-toggle" class={`live-toggle${on ? " is-on" : ""}`} disabled={busy} title={t.toggleTitle} onClick={toggle}>
                        {failure ?? (on ? t.on : t.off)}
                    </button>
                )}
            </header>
            {children}
            <div class="statusdock">
                <StatusBar />
            </div>
            {state && !readOnly && (
                <div id="live-notice" class={`live-notice ${state}`} role="status">
                    <span>{t[state]}</span>
                    <button type="button" disabled={busy} onClick={toggle}>{t.enable}</button>
                </div>
            )}
        </>
    )
}
