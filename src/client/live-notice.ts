export type NoticeState = "prompt" | "blocked" | null

/**
 * What the notice under the status bar should say about live updates.
 * "prompt": the browser never asked yet, so we explain first and let the user click to trigger the permission dialog.
 * "blocked": the user rejected notifications, which makes live updates impossible until they change it in the browser.
 */
export const noticeState = (i: { supported: boolean; configured: boolean; permission: NotificationPermission; on: boolean }): NoticeState => {
    if (!i.supported || !i.configured) return null
    if (i.permission === "denied") return "blocked"
    if (i.permission === "default" && !i.on) return "prompt"
    return null
}
