// The only user of the `rrule` library (keep it that way: src/rrule.test.ts checks). The library only parses the text; the
// parts are validated here and dates are found by our own search, because the library accepts values that make no sense
// and its search cannot be bounded: a rule that never matches runs until the year 9999 and blocks the process.
// Shared by the server, the worker and the dashboard bundle, so no other imports than src/limits.ts and nothing is logged.
//
// schedules.dtstart is a local wall-clock time, so rules are evaluated in "floating" time (a Date whose UTC fields are the
// local wall clock) and the result converted back to an instant in the user's timezone.
import { RRule } from "rrule"
import { MAX_COUNT, MAX_INTERVAL, RRULE_MAX_DAYS } from "./limits"

export type Frequency = "HOURLY" | "DAILY" | "WEEKLY" | "MONTHLY" | "YEARLY"
/** `day`: 0 = Monday ... 6 = Sunday. `n`: the nth such weekday of the month or year (negative: from its end), or every one. */
export type ByDay = { day: number; n: number | null }
export type Recurrence = {
    freq: Frequency
    interval: number
    count: number | null
    /** Floating, like dtstart. */
    until: Date | null
    byDay: ByDay[]
    byMonthDay: number[]
    byMonth: number[]
    /** 0 = Monday. */
    weekStart: number
}

export type Parsed = { ok: true; rule: Recurrence } | { ok: false; error: string }

/**
 * `ended`: COUNT or UNTIL is used up (normal). `gave_up`: no date within RRULE_MAX_DAYS examined days or before the year 9999,
 * so the rule (practically) never matches. `invalid`: the rule does not parse or uses something unsupported.
 */
export type Next = { status: "found"; at: Date } | { status: "ended" } | { status: "gave_up" } | { status: "invalid"; error: string }

// ---------------------------------------------------------------------------
// Parsing
// ---------------------------------------------------------------------------

const PARTS = new Set(["FREQ", "INTERVAL", "COUNT", "UNTIL", "BYDAY", "BYMONTHDAY", "BYMONTH", "WKST"])
const DAY = 86_400_000
const HOUR = 3_600_000

class Invalid extends Error {}
const check = (ok: boolean, message: string): void => {
    if (!ok) throw new Invalid(message)
}
const isInt = (v: unknown, min: number, max: number): v is number => typeof v === "number" && Number.isInteger(v) && v >= min && v <= max
const list = (v: unknown): unknown[] => (v === undefined || v === null ? [] : Array.isArray(v) ? v : [v])

/** UNTIL as written must be a real date: the library silently rolls month 13 over into the next year. */
const validUntil = (text: string, parsed: unknown): parsed is Date =>
    /^\d{8}(T\d{6}Z?)?$/.test(text) && parsed instanceof Date && !Number.isNaN(parsed.getTime()) && parsed.toISOString().replace(/[-:]|\.\d{3}/g, "").startsWith(text.replace(/Z$/, ""))

function parse(text: string): Recurrence {
    // The library ignores or rewrites some text (prefixes, TZID, repeated parts), so the parts are checked as written.
    check(!/[\r\n]/.test(text), "the rule must be one line")
    const written = new Map<string, string>()
    for (const part of text.split(";")) {
        const [name = "", value = "", ...rest] = part.split("=")
        const key = name.toUpperCase()
        check(PARTS.has(key), `unsupported part "${name}": use ${[...PARTS].join(", ")}`)
        check(value !== "" && rest.length === 0, `${key} needs a value`)
        check(!written.has(key), `${key} appears twice`)
        written.set(key, value)
    }

    const o = RRule.parseString(text)
    const freqs: Partial<Record<number, Frequency>> = { [RRule.YEARLY]: "YEARLY", [RRule.MONTHLY]: "MONTHLY", [RRule.WEEKLY]: "WEEKLY", [RRule.DAILY]: "DAILY", [RRule.HOURLY]: "HOURLY" }
    const freq = o.freq === undefined ? undefined : freqs[o.freq]
    if (!freq) throw new Invalid("FREQ must be HOURLY, DAILY, WEEKLY, MONTHLY or YEARLY")

    const interval = written.has("INTERVAL") ? o.interval : 1
    if (!isInt(interval, 1, MAX_INTERVAL)) throw new Invalid(`INTERVAL must be 1 to ${MAX_INTERVAL}`)
    const count = written.has("COUNT") ? o.count : null
    if (count !== null && !isInt(count, 1, MAX_COUNT)) throw new Invalid(`COUNT must be 1 to ${MAX_COUNT}`)
    const until = written.has("UNTIL") ? o.until : null
    if (until !== null && !validUntil(written.get("UNTIL")!, until)) throw new Invalid("UNTIL must be a date like 20301231T235959Z")

    const byMonth = list(o.bymonth).map((m) => {
        if (!isInt(m, 1, 12)) throw new Invalid("BYMONTH must be 1 to 12")
        return m
    })
    const byMonthDay = list(o.bymonthday).map((m) => {
        if (!isInt(m, -31, 31) || m === 0) throw new Invalid("BYMONTHDAY must be 1 to 31, or -1 to -31 from the end of the month")
        return m
    })
    // An ordinal counts within the month, or within the year for a yearly rule that names no month.
    const maxNth = freq === "MONTHLY" || (freq === "YEARLY" && byMonth.length) ? 5 : freq === "YEARLY" ? 53 : 0
    const byDay = list(o.byweekday).map((v): ByDay => {
        const { weekday, n } = (v ?? {}) as { weekday?: unknown; n?: number }
        if (!isInt(weekday, 0, 6)) throw new Invalid("BYDAY must list weekdays: MO, TU, WE, TH, FR, SA, SU")
        if (!n) return { day: weekday, n: null }
        check(maxNth > 0, "a numbered weekday such as 2TU needs FREQ=MONTHLY or YEARLY")
        check(isInt(n, -maxNth, maxNth), `a numbered weekday must be within 1 to ${maxNth}, or -1 to -${maxNth}`)
        return { day: weekday, n }
    })
    const weekStart = written.has("WKST") ? (o.wkst as { weekday?: unknown } | undefined)?.weekday : 0
    if (!isInt(weekStart, 0, 6)) throw new Invalid("WKST must be a weekday: MO, TU, WE, TH, FR, SA, SU")

    return { freq, interval, count, until, byDay, byMonthDay, byMonth, weekStart }
}

/** Parses and validates an RRULE value such as "FREQ=YEARLY;BYMONTH=3;BYMONTHDAY=3". Never throws. */
export function parseRecurrence(text: string): Parsed {
    try {
        return { ok: true, rule: parse(text) }
    } catch (e) {
        return { ok: false, error: e instanceof Invalid ? e.message : "not a valid RRULE" }
    }
}

// ---------------------------------------------------------------------------
// Search
// ---------------------------------------------------------------------------

/** Days since 1970-01-01 (month 0 = January; out of range values roll over). Safe for years below 100, unlike Date.UTC. */
const epochDay = (year: number, month: number, day: number) => new Date(0).setUTCFullYear(year, month, day) / DAY
/** 0 = Monday. 1970-01-01 was a Thursday. */
const weekdayOf = (day: number) => (((day + 3) % 7) + 7) % 7
const LAST_DAY = epochDay(9999, 11, 31)

/** The missing BY parts come from the start (RFC 5545, as the library does it). */
export function withDefaults(rule: Recurrence, start: Date): Recurrence {
    if (rule.byDay.length || rule.byMonthDay.length) return rule
    const byMonthDay = [start.getUTCDate()]
    if (rule.freq === "YEARLY") return { ...rule, byMonthDay, byMonth: rule.byMonth.length ? rule.byMonth : [start.getUTCMonth() + 1] }
    if (rule.freq === "MONTHLY") return { ...rule, byMonthDay }
    if (rule.freq === "WEEKLY") return { ...rule, byDay: [{ day: weekdayOf(Math.floor(start.getTime() / DAY)), n: null }] }
    return rule
}

function matches(rule: Recurrence, day: number): boolean {
    const date = new Date(day * DAY)
    const year = date.getUTCFullYear()
    const month = date.getUTCMonth()
    if (rule.byMonth.length && !rule.byMonth.includes(month + 1)) return false
    if (rule.byMonthDay.length) {
        const n = date.getUTCDate()
        const fromEnd = n - (epochDay(year, month + 1, 1) - epochDay(year, month, 1)) - 1
        if (!rule.byMonthDay.includes(n) && !rule.byMonthDay.includes(fromEnd)) return false
    }
    if (!rule.byDay.length) return true
    const weekday = weekdayOf(day)
    // Like the library: plain and numbered weekdays in one rule must both hold.
    const plain = rule.byDay.filter((d) => d.n === null)
    if (plain.length && !plain.some((d) => d.day === weekday)) return false
    const numbered = rule.byDay.filter((d) => d.n !== null)
    if (!numbered.length) return true
    const inMonth = rule.freq === "MONTHLY" || rule.byMonth.length > 0
    const first = inMonth ? epochDay(year, month, 1) : epochDay(year, 0, 1)
    const next = inMonth ? epochDay(year, month + 1, 1) : epochDay(year + 1, 0, 1)
    const forward = Math.floor((day - first) / 7) + 1
    const backward = -(Math.floor((next - 1 - day) / 7) + 1)
    return numbered.some((d) => d.day === weekday && (d.n === forward || d.n === backward))
}

/** The days a period covers. Periods are numbered from the start's one; hourly rules are searched a day at a time. */
function periods(rule: Recurrence, start: Date) {
    const startDay = Math.floor(start.getTime() / DAY)
    const year = start.getUTCFullYear()
    const month = start.getUTCMonth()
    const weekStart = startDay - ((weekdayOf(startDay) - rule.weekStart + 7) % 7)
    const range = (from: number, to: number) => Array.from({ length: to - from }, (_, i) => from + i)
    const { freq, interval } = rule

    if (freq === "YEARLY")
        return {
            first: (p: number) => epochDay(year + p * interval, 0, 1),
            days: (p: number) => {
                const y = year + p * interval
                const months = rule.byMonth.length ? [...new Set(rule.byMonth)].sort((a, b) => a - b) : range(1, 13)
                return months.flatMap((m) => range(epochDay(y, m - 1, 1), epochDay(y, m, 1)))
            },
            of: (date: Date) => Math.floor((date.getUTCFullYear() - year) / interval),
        }
    if (freq === "MONTHLY")
        return {
            first: (p: number) => epochDay(year, month + p * interval, 1),
            days: (p: number) => range(epochDay(year, month + p * interval, 1), epochDay(year, month + p * interval + 1, 1)),
            of: (date: Date) => Math.floor(((date.getUTCFullYear() - year) * 12 + date.getUTCMonth() - month) / interval),
        }
    const [origin, length] = freq === "WEEKLY" ? [weekStart, 7 * interval] : freq === "DAILY" ? [startDay, interval] : [startDay, 1]
    return {
        first: (p: number) => origin + p * length,
        days: (p: number) => (freq === "WEEKLY" ? range(origin + p * length, origin + p * length + 7) : [origin + p * length]),
        of: (date: Date) => Math.floor((Math.floor(date.getTime() / DAY) - origin) / length),
    }
}

/** The occurrences (floating, in ms) that fall on a matching day. */
function times(rule: Recurrence, start: Date, day: number): number[] {
    const timeOfDay = ((start.getTime() % DAY) + DAY) % DAY
    if (rule.freq !== "HOURLY") return [day * DAY + timeOfDay]
    // Every `interval` hours counted from the start, keeping its minutes and seconds.
    const startHour = Math.floor(start.getTime() / HOUR)
    const offset = (((startHour - day * 24) % rule.interval) + rule.interval) % rule.interval
    const out: number[] = []
    for (let hour = offset; hour < 24; hour += rule.interval) out.push((day * 24 + hour) * HOUR + (timeOfDay % HOUR))
    return out
}

function search(rule: Recurrence, start: Date, after: number, inclusive: boolean): Next {
    const full = withDefaults(rule, start)
    const period = periods(full, start)
    const until = rule.until?.getTime() ?? Infinity
    // COUNT counts every occurrence from the start; without it, jump to the period before the one `after` is in.
    let p = rule.count === null ? Math.max(0, period.of(new Date(Math.max(after, start.getTime()))) - 1) : 0
    let seen = 0
    for (let examined = 0; examined < RRULE_MAX_DAYS; p++) {
        const first = period.first(p)
        if (first * DAY > until) return { status: "ended" }
        if (!(first <= LAST_DAY)) break
        const days = period.days(p)
        examined += days.length
        for (const day of days) {
            if (day > LAST_DAY || !matches(full, day)) continue
            for (const at of times(full, start, day)) {
                if (at < start.getTime()) continue
                if (at > until) return { status: "ended" }
                seen++
                if (inclusive ? at >= after : at > after) return { status: "found", at: new Date(at) }
                if (rule.count !== null && seen >= rule.count) return { status: "ended" }
            }
        }
    }
    return { status: "gave_up" }
}

/** The first occurrence strictly after `after` (or at/after it when `inclusive`). All dates are floating. */
export function nextFloating(start: Date, rrule: string, after: Date, inclusive = false): Next {
    const parsed = parseRecurrence(rrule)
    if (!parsed.ok) return { status: "invalid", error: parsed.error }
    return search(parsed.rule, start, after.getTime(), inclusive)
}

// ---------------------------------------------------------------------------
// Time zones
// ---------------------------------------------------------------------------

/** The wall clock of `instant` in `timezone`, as a Date whose UTC fields hold it. */
export function toFloating(instant: Date, timezone: string): Date {
    const p = Object.fromEntries(
        new Intl.DateTimeFormat("en-US", { timeZone: timezone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric" })
            .formatToParts(instant)
            .map((x) => [x.type, Number(x.value)]),
    ) as Record<string, number>
    return new Date(Date.UTC(p.year!, p.month! - 1, p.day!, p.hour!, p.minute!, p.second!, ((instant.getTime() % 1000) + 1000) % 1000))
}

/** Inverse of toFloating (the first instant whose wall clock in `timezone` is `floating`). */
export function fromFloating(floating: Date, timezone: string): Date {
    let guess = new Date(floating)
    for (let i = 0; i < 2; i++) guess = new Date(floating.getTime() - (toFloating(guess, timezone).getTime() - guess.getTime()))
    return guess
}

/**
 * Like `nextFloating`, with `after` and the result as UTC instants; `dtstart` is local wall-clock time in `timezone`.
 * The result is never before `after` (nor equal to it, unless `inclusive`).
 */
export function nextOccurrence(dtstart: Date | string, rrule: string, timezone: string, after: Date, inclusive = false): Next {
    const start = typeof dtstart === "string" ? new Date(dtstart.replace(" ", "T") + "Z") : dtstart
    let next = nextFloating(start, rrule, toFloating(after, timezone), inclusive)
    // Around a clock change a later wall-clock time can be an earlier instant (a repeated time means its first pass, a
    // skipped one can fall before the jump): search on past it. Every search moves forward in wall-clock time and clocks
    // jump by about a day at most, so only the few occurrences that close to `after` can be passed over.
    while (next.status === "found") {
        const at = fromFloating(next.at, timezone)
        if (inclusive ? at >= after : at > after) return { status: "found", at }
        next = nextFloating(start, rrule, next.at)
    }
    return next
}
