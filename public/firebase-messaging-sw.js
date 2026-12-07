// Receives FCM data-only pushes (src/push.ts) and tells the open dashboard tabs to refresh. No Firebase SDK needed here.
self.addEventListener("install", () => self.skipWaiting())
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()))

self.addEventListener("push", (event) => {
    let stores = []
    let tab // the tab whose write caused this push (it ignores it)
    try {
        const data = event.data?.json()?.data
        stores = (data?.stores ?? "").split(",").filter(Boolean)
        tab = data?.tab
    } catch {}
    event.waitUntil(
        (async () => {
            const tabs = await self.clients.matchAll({ type: "window", includeUncontrolled: true })
            for (const t of tabs) t.postMessage({ type: "berta-live", stores, tab })
            // Browsers insist a push shows something unless a tab is visible: keep it to a blink instead of a stale banner.
            if (tabs.some((t) => t.visibilityState === "visible")) return
            await self.registration.showNotification("berta.co", { tag: "berta-live", silent: true })
            setTimeout(async () => (await self.registration.getNotifications({ tag: "berta-live" })).forEach((n) => n.close()), 500)
        })(),
    )
})

self.addEventListener("notificationclick", (event) => {
    event.notification.close()
    event.waitUntil(self.clients.openWindow("/dash"))
})
