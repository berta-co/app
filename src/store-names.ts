// The dashboard's data types. Shared by the server (push events) and the browser app, so it must stay dependency-free.
export const STORE_NAMES = ["me", "devices", "apps", "contacts", "groups", "templates", "schedules", "credits", "credit_packs", "limits", "onboarding"] as const;
export type StoreName = (typeof STORE_NAMES)[number];
/** A dashboard write's answer lists the stores it changed (src/changes.ts). */
export const CHANGED_HEADER = "X-Changed";
/** The writing tab's random id: sent with writes, copied into their pushes as `data.tab` (not `from`: FCM reserves it), which that tab ignores. */
export const TAB_HEADER = "X-Tab";
export const TAB_ID_PATTERN = /^[A-Za-z0-9]{8,32}$/;
