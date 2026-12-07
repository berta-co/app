// The dashboard tabs, in menu order, with their icons: shared by the dashboard menu and the guide page.
import { BookUser, CalendarClock, ChartColumn, ChartLine, FileText, Gift, ListClock, Settings, UsersRound, type IconNode } from "lucide"
import type { TabId } from "./i18n"

export const TAB_IDS: readonly TabId[] = ["setup", "contacts", "groups", "templates", "scheduling", "queue", "analytics", "usage", "referral"]
export const TAB_ICONS: Record<TabId, IconNode> = { setup: Settings, contacts: BookUser, groups: UsersRound, templates: FileText, scheduling: CalendarClock, queue: ListClock, analytics: ChartLine, usage: ChartColumn, referral: Gift }
