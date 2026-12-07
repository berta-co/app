// How long the credits last: the balance divided by the pace of the last 30 days (one credit per sent message).
import { db } from "../db"
import { getBalance, spentCount } from "./quota"
import { RUNWAY_WINDOW_DAYS } from "./limits"

/** Days until the balance reaches zero at the recent pace; null when nothing was sent recently (no estimate), 0 when already empty. */
export function daysLeft(balance: number, sentInWindow: number): number | null {
    if (balance <= 0) return 0
    if (sentInWindow <= 0) return null
    return (balance * RUNWAY_WINDOW_DAYS) / sentInWindow // multiply first: whole day counts stay exact
}

export type Runway = { balance: number; sent_30d: number; days_left: number | null }

export async function getRunway(userId: number, now = new Date()): Promise<Runway> {
    const since = new Date(now.getTime() - RUNWAY_WINDOW_DAYS * 86_400_000)
    const [balance, sent_30d] = await Promise.all([getBalance(userId), spentCount(userId, db, since)])
    return { balance, sent_30d, days_left: daysLeft(balance, sent_30d) }
}
