// What the sentence of every language's `describe` needs to know about a rule.
import { parseRecurrence, type ByDay, type Frequency } from "../rrule"

export type Rule = { freq: Frequency | null; interval: number; byday: string[]; bymonthday: number[]; bymonth: number[]; count: number | null; until: string | null; nth: { ordinal: number; day: string } | null; lastDay: boolean; simple: boolean }

/** RRULE weekday codes in the order of src/rrule.ts (0 = Monday). */
const CODES = ["MO", "TU", "WE", "TH", "FR", "SA", "SU"]

export function parseRule(rrule: string): Rule {
    const parsed = parseRecurrence(rrule)
    if (!parsed.ok) return { freq: null, interval: 1, byday: [], bymonthday: [], bymonth: [], count: null, until: null, nth: null, lastDay: false, simple: false }
    const { freq, interval, count, byDay, byMonthDay: bymonthday, byMonth: bymonth } = parsed.rule
    const code = (d: ByDay) => CODES[d.day]!
    // "second Tuesday" / "last day": only on their own, in a month or in one month of the year.
    const inOneMonth = freq === "MONTHLY" ? bymonth.length === 0 : freq === "YEARLY" && bymonth.length === 1
    const first = byDay[0]
    const nth = inOneMonth && byDay.length === 1 && bymonthday.length === 0 && first?.n && [-1, 1, 2, 3, 4].includes(first.n) ? { ordinal: first.n, day: code(first) } : null
    const lastDay = inOneMonth && byDay.length === 0 && bymonthday.length === 1 && bymonthday[0] === -1
    const none = (...parts: unknown[][]) => parts.every((p) => p.length === 0)
    // A sentence must say everything that narrows the rule; whatever it cannot say is shown by the caller's fallback instead.
    const simple =
        nth !== null ||
        lastDay ||
        (bymonthday.every((d) => d > 0) &&
            ((freq === "HOURLY" && none(byDay, bymonthday, bymonth)) ||
                (freq === "DAILY" && none(byDay, bymonthday, bymonth)) ||
                (freq === "WEEKLY" && none(bymonthday, bymonth) && byDay.every((d) => d.n === null)) ||
                (freq === "MONTHLY" && none(byDay, bymonth)) ||
                (freq === "YEARLY" && none(byDay) && (bymonth.length > 0 || bymonthday.length === 0))))
    const until = parsed.rule.until?.toISOString().slice(0, 10) ?? null
    return { freq, interval, byday: byDay.map(code), bymonthday, bymonth, count, until, nth, lastDay, simple }
}

export const DAY_CODES = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"]

/** Weekday and month names in the given locale (Intl), index 0 = Sunday / January. */
export function names(locale: string) {
    const day = new Intl.DateTimeFormat(locale, { weekday: "long", timeZone: "UTC" })
    const month = new Intl.DateTimeFormat(locale, { month: "long", timeZone: "UTC" })
    return {
        weekday: (code: string) => day.format(new Date(Date.UTC(2023, 0, 1 + DAY_CODES.indexOf(code)))),
        month: (m: number) => month.format(new Date(Date.UTC(2023, m - 1, 1))),
    }
}

/** dtstart is a local wall-clock "YYYY-MM-DDTHH:mm:ss". */
export const splitStart = (dtstart: string) => ({ date: dtstart.slice(0, 10), time: dtstart.slice(11, 16) })
