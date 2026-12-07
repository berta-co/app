// Pure helpers behind the Scheduling and Queue tabs.
import { nextFloating, nextOccurrence, parseRecurrence, toFloating, withDefaults, type Recurrence } from "../rrule"
import { DAY_CODES } from "../i18n/rrule-text"
import { MAX_COUNT, MAX_INTERVAL } from "../limits"

export const REPEATS = ["once", "daily", "weekly", "monthly", "yearly"] as const
export type Repeat = (typeof REPEATS)[number]

/** Which day of a month: a numbered day, or the first ... last of a weekday. */
export const PATTERNS = ["day", "first", "second", "third", "fourth", "last"] as const
export type Pattern = (typeof PATTERNS)[number]
const ORDINAL: Record<Exclude<Pattern, "day">, number> = { first: 1, second: 2, third: 3, fourth: 4, last: -1 }

/** What the schedule form holds. Each frequency reads only its own fields. */
export type Draft = {
    freq: Repeat
    /** "every N", as typed */
    interval: string
    /** number of messages, as typed; empty = forever */
    count: string
    /** HH:mm */
    time: string
    /** YYYY-MM-DD, for "once" */
    date: string
    /** 0 = Sunday */
    weekday: number
    /** 1..12 */
    month: number
    pattern: Pattern
    /** day of the month, -1 = the last one */
    day: number
}

const iso = (floating: Date) => floating.toISOString().slice(0, 19)

export function defaultDraft(zone: string, now: Date): Draft {
    const today = toFloating(now, zone)
    return {
        freq: "monthly", interval: "1", count: "", time: "09:00",
        date: iso(new Date(today.getTime() + 86_400_000)).slice(0, 10),
        weekday: today.getUTCDay(), month: today.getUTCMonth() + 1, pattern: "day", day: today.getUTCDate(),
    }
}

/** The most days `month` (1..12) can have. */
export const monthDays = (month: number) => new Date(Date.UTC(2024, month, 0)).getUTCDate()

/** A yearly schedule only offers days its month has (February up to 29). */
export const normalizeDraft = (d: Draft): Draft => (d.freq === "yearly" && d.day > monthDays(d.month) ? { ...d, day: monthDays(d.month) } : d)

/** Why some months or years get no message, if any do. */
export function skipNote(d: Draft): "months" | "leap" | null {
    if (d.pattern !== "day") return null
    if (d.freq === "monthly") return d.day > 28 ? "months" : null
    return d.freq === "yearly" && d.month === 2 && d.day === 29 ? "leap" : null
}

function baseRule(d: Draft): string {
    const monthDay = () => (d.pattern === "day" ? `BYMONTHDAY=${d.day}` : `BYDAY=${ORDINAL[d.pattern]}${DAY_CODES[d.weekday]}`)
    switch (d.freq) {
        case "once": return "FREQ=DAILY;COUNT=1"
        case "daily": return "FREQ=DAILY"
        case "weekly": return `FREQ=WEEKLY;BYDAY=${DAY_CODES[d.weekday]}`
        case "monthly": return `FREQ=MONTHLY;${monthDay()}`
        case "yearly": return `FREQ=YEARLY;BYMONTH=${d.month};${monthDay()}`
    }
}

const whole = (v: string, max: number) => /^\d+$/.test(v) && Number(v) >= 1 && Number(v) <= max

export type Built =
    /** `dtstart`, the first message, is wall-clock "YYYY-MM-DDTHH:mm:ss" in the user's timezone. */
    | { dtstart: string; rrule: string }
    | { error: "incomplete" | "numbers" | "past" }

/**
 * The schedule a draft describes. `dtstart` is the first matching time strictly after now: planning takes only what is
 * still ahead (src/planning.ts), so an earlier start would name a message that is never sent.
 */
export function buildSchedule(d: Draft, zone: string, now: Date): Built {
    const once = d.freq === "once"
    if (!d.time || (once && !d.date)) return { error: "incomplete" }
    if (!once && (!whole(d.interval, MAX_INTERVAL) || (d.count !== "" && !whole(d.count, MAX_COUNT)))) return { error: "numbers" }
    let rrule = baseRule(d)
    const wall = toFloating(now, zone)
    const anchor = new Date(`${once ? d.date : iso(wall).slice(0, 10)}T${d.time}:00Z`)
    // Found without INTERVAL / COUNT: the interval is then counted from this first match.
    const first = once ? null : nextFloating(anchor, rrule, wall)
    const start = once ? (anchor > wall ? anchor : null) : first?.status === "found" ? first.at : null
    if (!start) return { error: "past" }
    if (!once) {
        if (Number(d.interval) > 1) rrule += `;INTERVAL=${Number(d.interval)}`
        if (d.count !== "") rrule += `;COUNT=${Number(d.count)}`
    }
    return { dtstart: iso(start), rrule }
}

/** What a repeating rule means, for comparing two. WKST is left out: the form has no field for it, and an untouched rule is kept as written. */
const meaning = ({ freq, interval, count, until, byDay, byMonthDay, byMonth }: Recurrence) => JSON.stringify([freq, interval, count, until, byDay, byMonthDay, byMonth])

/**
 * The form filled in from a stored schedule, or null when the form cannot express its rule. Fields the rule does not use
 * come from the start. The rule built back from the draft must mean the same as the stored one, so nothing is lost.
 */
export function draftOf(s: { dtstart: string; rrule: string }, zone: string, now: Date): Draft | null {
    const parsed = parseRecurrence(s.rrule)
    if (!parsed.ok) return null
    const start = new Date(`${s.dtstart}Z`)
    const base: Draft = {
        ...defaultDraft(zone, now),
        date: s.dtstart.slice(0, 10), time: s.dtstart.slice(11, 16),
        weekday: start.getUTCDay(), month: start.getUTCMonth() + 1, day: start.getUTCDate(),
    }
    if (parsed.rule.count === 1) {
        // One message: the form's one-time choice, if it goes out at the start itself.
        const first = nextFloating(start, s.rrule, start, true)
        return first.status === "found" && first.at.getTime() === start.getTime() ? { ...base, freq: "once" } : null
    }
    const rule = withDefaults(parsed.rule, start)
    const freq = REPEATS.find((r) => r.toUpperCase() === rule.freq)
    if (!freq) return null
    const draft: Draft = { ...base, freq, interval: String(rule.interval), count: rule.count === null ? "" : String(rule.count) }
    const weekday = rule.byDay[0]
    if (weekday) {
        draft.weekday = (weekday.day + 1) % 7 // the rule counts from Monday, the form from Sunday
        if (weekday.n !== null) {
            const pattern = PATTERNS.find((p) => p !== "day" && ORDINAL[p] === weekday.n)
            if (!pattern) return null
            draft.pattern = pattern
        }
    }
    if (rule.byMonth.length) draft.month = rule.byMonth[0]!
    if (rule.byMonthDay.length) draft.day = rule.byMonthDay[0]!
    // A day the form's list does not have.
    const day = rule.byMonthDay[0]
    if (day !== undefined && (day < -1 || (freq === "yearly" && day > monthDays(draft.month)))) return null
    const shown = normalizeDraft(draft)
    let text = baseRule(shown)
    if (rule.interval > 1) text += `;INTERVAL=${rule.interval}`
    if (rule.count !== null) text += `;COUNT=${rule.count}`
    const built = parseRecurrence(text)
    return built.ok && meaning(built.rule) === meaning(rule) ? shown : null
}

/** The draft fields that decide when messages go out. */
const timingKey = (d: Draft) => JSON.stringify(d.freq === "once" ? [d.freq, d.date, d.time] : [baseRule(d), d.interval, d.count, d.time])

export type Edited = { dtstart: string; rrule: string; changed: boolean } | { error: "incomplete" | "numbers" | "past" }

/**
 * The start and rule to save for an edited schedule. While the timing is as it was (always so for a rule without a draft),
 * the stored ones are kept: building them again would move the start, from which INTERVAL and COUNT are counted.
 */
export function editedTiming(stored: { dtstart: string; rrule: string }, initial: Draft | null, draft: Draft | null, zone: string, now: Date): Edited {
    if (!initial || !draft || timingKey(initial) === timingKey(draft)) return { dtstart: stored.dtstart, rrule: stored.rrule, changed: false }
    const built = buildSchedule(draft, zone, now)
    return "error" in built ? built : { ...built, changed: true }
}

/** once / hourly / daily / weekly / monthly / yearly (a rule that cannot be read counts as once): drives a row's background color. */
export const freqOf = (rrule: string): string => {
    const parsed = parseRecurrence(rrule)
    return !parsed.ok || parsed.rule.count === 1 ? "once" : parsed.rule.freq.toLowerCase()
}

/** Every frequency a schedule can have, in list and legend order. Hourly is not a form choice (REPEATS), but the API and MCP accept it. */
export const FREQ_ORDER = ["once", "hourly", "daily", "weekly", "monthly", "yearly"] as const

const rank = (rrule: string) => (FREQ_ORDER as readonly string[]).indexOf(freqOf(rrule))

/** The Scheduling list order: does not repeat first, then from the most to the least frequent (stable within one frequency). */
export const byFrequency = <T extends { rrule: string }>(rows: readonly T[]): T[] => rows.toSorted((a, b) => rank(a.rrule) - rank(b.rrule))

/** The Scheduling list: by frequency, finished schedules last. */
export const inListOrder = <T extends { rrule: string; completed: boolean }>(rows: readonly T[]): T[] => byFrequency(rows).toSorted((a, b) => Number(a.completed) - Number(b.completed))

/**
 * Whether a row offers Pause / Resume. Never once finished, or when the recipient opted out. A one-time schedule has
 * nothing to pause (deleting cancels it); one that is already paused can be resumed while its time is still ahead, as
 * resuming plans from now and would find nothing after that.
 */
export function canToggle(s: { rrule: string; dtstart: string; active: boolean; completed: boolean; opted_out?: boolean }, zone: string, now: Date): boolean {
    if (s.completed || s.opted_out) return false
    return freqOf(s.rrule) !== "once" || (!s.active && nextOccurrence(s.dtstart, s.rrule, zone, now, false).status === "found")
}

/** The schedules with a message waiting, soonest first: the preview cards. Paused and finished ones have none. */
export const queuedOf = <T extends { active: boolean; next_run: string | null }>(rows: readonly T[]): T[] =>
    rows.filter((s) => s.active && s.next_run).toSorted((a, b) => a.next_run!.localeCompare(b.next_run!))

/** How far away a send is, in the user's timezone: drives a preview card's background color. */
export function bucketOf(next: Date, now: Date, zone: string): "today" | "week" | "month" | "later" {
    const ymd = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: zone }).format(d)
    const days = Math.round((Date.parse(ymd(next)) - Date.parse(ymd(now))) / 86_400_000)
    return days <= 0 ? "today" : days < 7 ? "week" : days < 31 ? "month" : "later"
}
