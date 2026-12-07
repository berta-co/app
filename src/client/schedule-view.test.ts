import { expect, test } from "bun:test"
import { nextOccurrence } from "../rrule"
import { FREQ_ORDER, buildSchedule, bucketOf, byFrequency, canToggle, inListOrder, defaultDraft, draftOf, editedTiming, freqOf, normalizeDraft, skipNote, type Draft, queuedOf } from "./schedule-view"

test("freqOf", () => {
    expect(freqOf("FREQ=DAILY;COUNT=1")).toBe("once")
    expect(freqOf("FREQ=YEARLY;BYMONTH=3;BYMONTHDAY=3")).toBe("yearly")
    expect(freqOf("FREQ=WEEKLY;BYDAY=WE")).toBe("weekly")
})

test("every frequency, hourly included, has a row color and a legend chip color", async () => {
    expect(FREQ_ORDER).toContain("hourly")
    expect(freqOf("FREQ=HOURLY;INTERVAL=2")).toBe("hourly")
    const css = await Bun.file("public/style.css").text()
    for (const f of FREQ_ORDER) {
        expect(css).toContain(`.sched-card.freq-${f} {`)
        expect(css).toContain(`.chip.freq-${f} {`)
    }
})

test("byFrequency: once first, then hourly to yearly, equal frequencies keep their order", () => {
    const rules = ["FREQ=YEARLY", "FREQ=WEEKLY;BYDAY=WE", "FREQ=DAILY", "FREQ=HOURLY", "FREQ=MONTHLY", "FREQ=DAILY;COUNT=1", "FREQ=WEEKLY;BYDAY=MO"]
    const rows = rules.map((rrule) => ({ rrule }))
    expect(byFrequency(rows).map((r) => r.rrule)).toEqual([
        "FREQ=DAILY;COUNT=1", "FREQ=HOURLY", "FREQ=DAILY", "FREQ=WEEKLY;BYDAY=WE", "FREQ=WEEKLY;BYDAY=MO", "FREQ=MONTHLY", "FREQ=YEARLY",
    ])
    expect(rows.map((r) => r.rrule)).toEqual(rules) // the input is not mutated
})

test("bucketOf uses the user's timezone for the day boundary", () => {
    const now = new Date("2026-11-25T10:00:00Z")
    expect(bucketOf(new Date("2026-11-25T23:00:00Z"), now, "UTC")).toBe("today")
    expect(bucketOf(new Date("2026-11-25T23:00:00Z"), now, "Asia/Jerusalem")).toBe("week") // already the 26th there
    expect(bucketOf(new Date("2026-11-30T10:00:00Z"), now, "UTC")).toBe("week")
    expect(bucketOf(new Date("2026-12-10T10:00:00Z"), now, "UTC")).toBe("month")
    expect(bucketOf(new Date("2027-03-01T10:00:00Z"), now, "UTC")).toBe("later")
})

// Thursday 2026-11-26, 15:00 in UTC.
const NOW = new Date("2026-11-26T15:00:00Z")
const draft = (patch: Partial<Draft> = {}): Draft => ({ ...defaultDraft("UTC", NOW), ...patch })
const built = (patch: Partial<Draft>, zone = "UTC", now = NOW) => {
    const r = buildSchedule(draft(patch), zone, now)
    if ("error" in r) throw new Error(r.error)
    return r
}

test("defaultDraft comes from today in the user's timezone; the one-time date is tomorrow", () => {
    expect(defaultDraft("UTC", NOW)).toEqual({ freq: "monthly", interval: "1", count: "", time: "09:00", date: "2026-11-27", weekday: 4, month: 11, pattern: "day", day: 26 })
    // 23:00 UTC is already Friday the 27th in Jerusalem
    expect(defaultDraft("Asia/Jerusalem", new Date("2026-11-26T23:00:00Z"))).toMatchObject({ date: "2026-11-28", weekday: 5, day: 27 })
})

test("a time that already passed today starts at the next occurrence, so nothing is sent at once", () => {
    expect(built({ freq: "daily" }).dtstart).toBe("2026-11-27T09:00:00")
    expect(built({ freq: "daily", time: "18:00" }).dtstart).toBe("2026-11-26T18:00:00")
    expect(built({ freq: "daily", time: "15:00" }).dtstart).toBe("2026-11-27T15:00:00") // strictly after now
})

test("now is read on the user's wall clock", () => {
    // 15:00 UTC is 10:00 in New York: 12:00 is still ahead today
    expect(built({ freq: "daily", time: "12:00" }, "America/New_York").dtstart).toBe("2026-11-26T12:00:00")
})

test("each frequency saves its RRULE and first date", () => {
    const of = (patch: Partial<Draft>) => { const { rrule, dtstart } = built(patch); return [rrule, dtstart.slice(0, 10)] }
    expect(of({ freq: "daily" })).toEqual(["FREQ=DAILY", "2026-11-27"])
    expect(of({ freq: "weekly", weekday: 1 })).toEqual(["FREQ=WEEKLY;BYDAY=MO", "2026-11-30"])
    expect(of({ freq: "monthly", day: 15 })).toEqual(["FREQ=MONTHLY;BYMONTHDAY=15", "2026-12-15"])
    expect(of({ freq: "monthly", day: -1 })).toEqual(["FREQ=MONTHLY;BYMONTHDAY=-1", "2026-11-30"])
    expect(of({ freq: "monthly", pattern: "second", weekday: 2 })).toEqual(["FREQ=MONTHLY;BYDAY=2TU", "2026-12-08"])
    expect(of({ freq: "monthly", pattern: "last", weekday: 5 })).toEqual(["FREQ=MONTHLY;BYDAY=-1FR", "2026-11-27"])
    expect(of({ freq: "yearly", month: 3, day: 3 })).toEqual(["FREQ=YEARLY;BYMONTH=3;BYMONTHDAY=3", "2027-03-03"])
    expect(of({ freq: "yearly", month: 5, pattern: "second", weekday: 0 })).toEqual(["FREQ=YEARLY;BYMONTH=5;BYDAY=2SU", "2027-05-09"])
    expect(of({ freq: "yearly", month: 2, day: 29 })).toEqual(["FREQ=YEARLY;BYMONTH=2;BYMONTHDAY=29", "2028-02-29"])
})

test("interval and count are added to the rule; the first date ignores the interval", () => {
    const r = built({ freq: "weekly", weekday: 1, interval: "2", count: "3" })
    expect(r.rrule).toBe("FREQ=WEEKLY;BYDAY=MO;INTERVAL=2;COUNT=3")
    expect(r.dtstart).toBe("2026-11-30T09:00:00")
})

test("the planner's first occurrence is the previewed one", () => {
    for (const freq of ["once", "daily", "weekly", "monthly", "yearly"] as const) {
        const r = built({ freq, interval: "3" })
        const next = nextOccurrence(r.dtstart, r.rrule, "UTC", new Date(NOW.getTime() - 24 * 3600_000), true)
        expect(next.status === "found" && next.at.toISOString().slice(0, 19)).toBe(r.dtstart)
    }
})

test("once uses the chosen date and ignores interval and count", () => {
    expect(built({ freq: "once", date: "2027-01-02", interval: "5", count: "9" })).toEqual({ rrule: "FREQ=DAILY;COUNT=1", dtstart: "2027-01-02T09:00:00" })
})

test("errors: a past one-time message, missing fields, bad numbers", () => {
    const err = (patch: Partial<Draft>) => buildSchedule(draft(patch), "UTC", NOW)
    expect(err({ freq: "once", date: "2026-11-26" })).toEqual({ error: "past" })
    expect(err({ freq: "once", date: "" })).toEqual({ error: "incomplete" })
    expect(err({ freq: "daily", time: "" })).toEqual({ error: "incomplete" })
    for (const interval of ["", "0", "1.5", "-2", "1000"]) expect(err({ freq: "daily", interval })).toEqual({ error: "numbers" })
    for (const count of ["0", "2.5", "10000"]) expect(err({ freq: "daily", count })).toEqual({ error: "numbers" })
})

test("a yearly day is clamped to the month; a monthly one is not", () => {
    expect(normalizeDraft(draft({ freq: "yearly", month: 2, day: 31 })).day).toBe(29)
    expect(normalizeDraft(draft({ freq: "yearly", month: 4, day: 31 })).day).toBe(30)
    expect(normalizeDraft(draft({ freq: "yearly", month: 4, day: -1 })).day).toBe(-1)
    expect(normalizeDraft(draft({ freq: "monthly", month: 2, day: 31 })).day).toBe(31)
})

test("skipNote warns about days that not every month or year has", () => {
    expect(skipNote(draft({ freq: "monthly", day: 31 }))).toBe("months")
    expect(skipNote(draft({ freq: "monthly", day: 28 }))).toBeNull()
    expect(skipNote(draft({ freq: "monthly", day: 31, pattern: "first" }))).toBeNull()
    expect(skipNote(draft({ freq: "yearly", month: 2, day: 29 }))).toBe("leap")
    expect(skipNote(draft({ freq: "yearly", month: 3, day: 31 }))).toBeNull()
    expect(skipNote(draft({ freq: "daily", day: 31 }))).toBeNull()
})

const row = (p: Partial<Parameters<typeof canToggle>[0]> = {}) => ({ rrule: "FREQ=DAILY", dtstart: "2026-03-10T09:00:00", active: true, completed: false, opted_out: false, ...p })
const NOON = new Date("2026-03-10T12:00:00Z")

test("canToggle: a repeating schedule can be paused and resumed until it is finished or opted out", () => {
    expect(canToggle(row(), "UTC", NOON)).toBe(true)
    expect(canToggle(row({ active: false }), "UTC", NOON)).toBe(true)
    expect(canToggle(row({ completed: true }), "UTC", NOON)).toBe(false)
    expect(canToggle(row({ opted_out: true }), "UTC", NOON)).toBe(false)
})

test("canToggle: a one-time schedule only offers Resume, and only while its time is ahead in the user's timezone", () => {
    const once = { rrule: "FREQ=DAILY;COUNT=1", dtstart: "2026-03-10T13:00:00" }
    expect(canToggle(row(once), "UTC", NOON)).toBe(false)
    expect(canToggle(row({ ...once, active: false }), "UTC", NOON)).toBe(true)
    expect(canToggle(row({ ...once, active: false }), "Asia/Jerusalem", NOON)).toBe(false) // 13:00 there has passed
    expect(canToggle(row({ ...once, active: false, completed: true }), "UTC", NOON)).toBe(false)
})

test("inListOrder: by frequency, finished schedules last", () => {
    const rows = [row({ rrule: "FREQ=DAILY;COUNT=1", completed: true }), row({ rrule: "FREQ=YEARLY" }), row({ rrule: "FREQ=DAILY" })]
    expect(inListOrder(rows)).toEqual([rows[2]!, rows[1]!, rows[0]!])
})

const read = (rrule: string, dtstart = "2026-03-10T09:30:00") => draftOf({ rrule, dtstart }, "UTC", NOW)

test("draftOf reads back every schedule the form can build", () => {
    const drafts: Partial<Draft>[] = [
        { freq: "once", date: "2027-01-02" },
        { freq: "daily" },
        { freq: "weekly", weekday: 1, interval: "2", count: "3" },
        { freq: "monthly", day: 31 },
        { freq: "monthly", day: -1 },
        { freq: "monthly", pattern: "second", weekday: 2 },
        { freq: "monthly", pattern: "last", weekday: 5 },
        { freq: "yearly", month: 2, day: 29 },
        { freq: "yearly", month: 5, pattern: "fourth", weekday: 0, count: "2" },
    ]
    for (const patch of drafts) {
        const first = built(patch)
        const back = draftOf(first, "UTC", NOW)
        expect(back).not.toBeNull()
        expect(buildSchedule(back!, "UTC", NOW)).toEqual(first)
    }
})

test("draftOf takes what a rule leaves out from the start", () => {
    // 2026-03-10 is a Tuesday
    expect(read("FREQ=WEEKLY")).toMatchObject({ freq: "weekly", weekday: 2, time: "09:30" })
    expect(read("FREQ=MONTHLY;INTERVAL=1")).toMatchObject({ freq: "monthly", pattern: "day", day: 10, interval: "1", count: "" })
    expect(read("FREQ=YEARLY")).toMatchObject({ freq: "yearly", month: 3, pattern: "day", day: 10 })
    expect(read("FREQ=YEARLY;BYMONTH=7")).toMatchObject({ freq: "yearly", month: 7, day: 10 })
    expect(read("BYMONTHDAY=3;FREQ=MONTHLY;WKST=SU")).toMatchObject({ freq: "monthly", day: 3 })
})

test("draftOf: a single message is one-time when it goes out at the start", () => {
    expect(read("FREQ=YEARLY;COUNT=1")).toMatchObject({ freq: "once", date: "2026-03-10", time: "09:30" })
    expect(read("FREQ=MONTHLY;BYMONTHDAY=15;COUNT=1")).toBeNull() // sent on the 15th, not on the start date
})

test("draftOf refuses what the form cannot express", () => {
    for (const rrule of [
        "FREQ=HOURLY",
        "FREQ=DAILY;UNTIL=20301231T235959Z",
        "FREQ=DAILY;BYDAY=MO",
        "FREQ=DAILY;BYMONTH=3",
        "FREQ=WEEKLY;BYDAY=MO,WE",
        "FREQ=WEEKLY;BYDAY=MO;BYMONTH=3",
        "FREQ=MONTHLY;BYDAY=MO",
        "FREQ=MONTHLY;BYDAY=5MO",
        "FREQ=MONTHLY;BYDAY=-2MO",
        "FREQ=MONTHLY;BYDAY=1MO,3MO",
        "FREQ=MONTHLY;BYMONTHDAY=-2",
        "FREQ=MONTHLY;BYMONTHDAY=1,15",
        "FREQ=MONTHLY;BYMONTHDAY=13;BYDAY=FR",
        "FREQ=YEARLY;BYMONTHDAY=3",
        "FREQ=YEARLY;BYMONTH=3,9;BYMONTHDAY=3",
        "FREQ=YEARLY;BYMONTH=2;BYMONTHDAY=30",
        "FREQ=YEARLY;BYDAY=20MO",
        "nonsense",
    ]) expect([rrule, read(rrule)]).toEqual([rrule, null])
})

test("editedTiming keeps the stored start and rule while the timing is untouched", () => {
    const stored = { dtstart: "2025-01-07T09:30:15", rrule: "FREQ=WEEKLY;INTERVAL=2;COUNT=5" }
    const initial = draftOf(stored, "UTC", NOW)!
    const kept = { ...stored, changed: false }
    expect(editedTiming(stored, initial, initial, "UTC", NOW)).toEqual(kept)
    // fields the chosen frequency does not read do not count
    expect(editedTiming(stored, initial, { ...initial, month: 8, date: "2030-01-01" }, "UTC", NOW)).toEqual(kept)
    // a rule the form cannot show has no draft at all
    const hourly = { dtstart: "2025-01-07T09:30:00", rrule: "FREQ=HOURLY" }
    expect(editedTiming(hourly, null, null, "UTC", NOW)).toEqual({ ...hourly, changed: false })
})

test("editedTiming builds a new start and rule once the timing changes", () => {
    const stored = { dtstart: "2025-01-07T09:30:00", rrule: "FREQ=DAILY" }
    const initial = draftOf(stored, "UTC", NOW)!
    expect(editedTiming(stored, initial, { ...initial, time: "18:00" }, "UTC", NOW)).toEqual({ dtstart: "2026-11-26T18:00:00", rrule: "FREQ=DAILY", changed: true })
    expect(editedTiming(stored, initial, { ...initial, count: "2" }, "UTC", NOW)).toEqual({ dtstart: "2026-11-27T09:30:00", rrule: "FREQ=DAILY;COUNT=2", changed: true })
    expect(editedTiming(stored, initial, { ...initial, time: "" }, "UTC", NOW)).toEqual({ error: "incomplete" })
    const once = { dtstart: "2027-01-02T09:00:00", rrule: "FREQ=DAILY;COUNT=1" }
    const onceDraft = draftOf(once, "UTC", NOW)!
    expect(editedTiming(once, onceDraft, { ...onceDraft, date: "2027-01-03" }, "UTC", NOW)).toEqual({ dtstart: "2027-01-03T09:00:00", rrule: "FREQ=DAILY;COUNT=1", changed: true })
})

test("draftOf: an unused day from the start does not matter", () => {
    expect(read("FREQ=YEARLY;BYMONTH=4;BYDAY=1MO", "2026-03-31T09:00:00")).toMatchObject({ freq: "yearly", month: 4, pattern: "first", weekday: 1, day: 30 })
})

test("queuedOf: the schedules with a message waiting, soonest first; paused and finished ones have none", () => {
    const rows = [
        { id: 1, active: true, next_run: "2027-03-02T09:00:00.000Z" },
        { id: 2, active: false, next_run: "2027-03-01T09:00:00.000Z" },
        { id: 3, active: true, next_run: null },
        { id: 4, active: true, next_run: "2027-03-01T10:00:00.000Z" },
    ]
    expect(queuedOf(rows).map((r) => r.id)).toEqual([4, 1])
})
