import { expect, test } from "bun:test"
import { RRule } from "rrule"
import { nextFloating, nextOccurrence, parseRecurrence, type Next } from "./rrule"

const d = (s: string) => new Date(s)
const found = (s: string): Next => ({ status: "found", at: d(s) })

/** Runs `f` and fails if it took longer than `ms`. */
const within = <T>(ms: number, f: () => T): T => {
    const t = performance.now()
    const r = f()
    expect(performance.now() - t).toBeLessThan(ms)
    return r
}

// ---------------------------------------------------------------------------
// Parsing and validation
// ---------------------------------------------------------------------------

test("parses the supported parts", () => {
    expect(parseRecurrence("FREQ=MONTHLY;INTERVAL=3;BYDAY=-1FR;COUNT=4;WKST=SU")).toEqual({
        ok: true,
        rule: { freq: "MONTHLY", interval: 3, count: 4, until: null, byDay: [{ day: 4, n: -1 }], byMonthDay: [], byMonth: [], weekStart: 6 },
    })
    expect(parseRecurrence("FREQ=YEARLY;BYMONTH=1,2;BYMONTHDAY=1,-1;UNTIL=20300101T090000Z")).toEqual({
        ok: true,
        rule: { freq: "YEARLY", interval: 1, count: null, until: d("2030-01-01T09:00:00Z"), byDay: [], byMonthDay: [1, -1], byMonth: [1, 2], weekStart: 0 },
    })
})

test.each([
    "FREQ=DAILY",
    "FREQ=HOURLY;INTERVAL=999",
    "FREQ=WEEKLY;BYDAY=MO,WE,FR;COUNT=9999",
    "FREQ=DAILY;UNTIL=20300101",
    "FREQ=MONTHLY;BYDAY=1MO,3MO",
    "FREQ=MONTHLY;BYDAY=+5TU",
    "FREQ=YEARLY;BYDAY=53MO",
    "FREQ=YEARLY;BYMONTH=5;BYDAY=2SU",
    "FREQ=MONTHLY;BYMONTHDAY=-31",
])("accepts %s", (r) => {
    expect(parseRecurrence(r).ok).toBe(true)
})

test.each([
    "",
    "nonsense",
    "INTERVAL=2",
    "FREQ=NOPE",
    "FREQ=MINUTELY",
    "FREQ=SECONDLY",
    "FREQ=DAILY;",
    "FREQ=DAILY;FOO=1",
    "FREQ=DAILY;TZID=x",
    "FREQ=DAILY;FREQ=HOURLY",
    "RRULE:FREQ=DAILY",
    "DTSTART:20200101T000000Z\nRRULE:FREQ=DAILY",
    "FREQ=DAILY\nFREQ=DAILY",
    "FREQ=DAILY;INTERVAL=0",
    "FREQ=DAILY;INTERVAL=-1",
    "FREQ=DAILY;INTERVAL=1000",
    "FREQ=DAILY;INTERVAL=abc",
    "FREQ=DAILY;INTERVAL=1.5",
    "FREQ=DAILY;COUNT=0",
    "FREQ=DAILY;COUNT=10000",
    "FREQ=DAILY;COUNT=",
    "FREQ=DAILY;BYMONTH=13",
    "FREQ=DAILY;BYMONTH=0",
    "FREQ=DAILY;BYMONTH=",
    "FREQ=DAILY;BYMONTHDAY=0",
    "FREQ=DAILY;BYMONTHDAY=32",
    "FREQ=DAILY;BYMONTHDAY=-32",
    "FREQ=DAILY;BYDAY=XX",
    "FREQ=DAILY;BYDAY=mo",
    "FREQ=MONTHLY;BYDAY=0MO",
    "FREQ=MONTHLY;BYDAY=6MO",
    "FREQ=YEARLY;BYDAY=54MO",
    "FREQ=YEARLY;BYMONTH=5;BYDAY=6SU",
    "FREQ=WEEKLY;BYDAY=2TU",
    "FREQ=DAILY;BYDAY=1MO",
    "FREQ=WEEKLY;WKST=XX",
    "FREQ=DAILY;UNTIL=garbage",
    "FREQ=DAILY;UNTIL=20301399T000000Z",
    "FREQ=DAILY;BYHOUR=99",
    "FREQ=HOURLY;INTERVAL=24;BYHOUR=10",
    "FREQ=DAILY;BYMINUTE=1",
    "FREQ=DAILY;BYSECOND=1",
    "FREQ=MONTHLY;BYSETPOS=0;BYDAY=MO",
    "FREQ=MONTHLY;BYSETPOS=1;BYDAY=MO",
    "FREQ=YEARLY;BYYEARDAY=1",
    "FREQ=YEARLY;BYWEEKNO=1",
    "FREQ=YEARLY;BYEASTER=1000000",
])("rejects %j with a reason, without throwing", (r) => {
    const p = parseRecurrence(r)
    expect(p.ok).toBe(false)
    expect((p as { error: string }).error).toBeTruthy()
    expect(nextFloating(d("2027-01-01T09:00:00Z"), r, d("2027-01-01T00:00:00Z")).status).toBe("invalid")
})

// ---------------------------------------------------------------------------
// Finding dates
// ---------------------------------------------------------------------------

test("yearly 09:00 local keeps wall-clock time across DST (Asia/Jerusalem)", () => {
    // Mar 3 is winter time (UTC+2) -> 07:00Z; Aug 15 is summer time (UTC+3) -> 06:00Z
    expect(nextOccurrence(d("2020-03-03T09:00:00Z"), "FREQ=YEARLY;BYMONTH=3;BYMONTHDAY=3", "Asia/Jerusalem", d("2026-01-01T00:00:00Z"))).toEqual(found("2026-03-03T07:00:00Z"))
    expect(nextOccurrence(d("2020-08-15T09:00:00Z"), "FREQ=YEARLY;BYMONTH=8;BYMONTHDAY=15", "Asia/Jerusalem", d("2026-01-01T00:00:00Z"))).toEqual(found("2026-08-15T06:00:00Z"))
})

test("occurrence is strictly after `after`, or at it when inclusive", () => {
    const start = d("2030-01-01T09:00:00Z")
    expect(nextOccurrence(d("2020-03-03T09:00:00Z"), "FREQ=YEARLY", "UTC", d("2026-03-03T09:00:00Z"))).toEqual(found("2027-03-03T09:00:00Z"))
    expect(nextOccurrence(start, "FREQ=DAILY;COUNT=1", "UTC", start, true)).toEqual(found("2030-01-01T09:00:00Z"))
})

test("a rule that used up its COUNT or passed its UNTIL has ended", () => {
    const start = d("2030-01-01T09:00:00Z")
    expect(nextOccurrence(start, "FREQ=DAILY;COUNT=1", "UTC", start)).toEqual({ status: "ended" })
    expect(nextOccurrence(start, "FREQ=DAILY;COUNT=1", "UTC", d("2029-01-01T00:00:00Z"))).toEqual(found("2030-01-01T09:00:00Z"))
    expect(nextOccurrence(start, "FREQ=DAILY;UNTIL=20300105T090000Z", "UTC", d("2030-01-04T10:00:00Z"))).toEqual(found("2030-01-05T09:00:00Z"))
    expect(nextOccurrence(start, "FREQ=DAILY;UNTIL=20300105T090000Z", "UTC", d("2040-01-01T00:00:00Z"))).toEqual({ status: "ended" })
    expect(nextOccurrence(start, "FREQ=HOURLY;BYMONTH=2;BYMONTHDAY=30;UNTIL=20310101T000000Z", "UTC", start)).toEqual({ status: "ended" })
})

test("string dtstart from the DB is accepted", () => {
    expect(nextOccurrence("2030-01-01 09:00:00", "FREQ=DAILY;COUNT=1", "America/New_York", d("2029-01-01T00:00:00Z"))).toEqual(found("2030-01-01T14:00:00Z"))
})

test("Feb 29 skips to the next leap year, also across 2100 (not a leap year)", () => {
    const rule = "FREQ=YEARLY;BYMONTH=2;BYMONTHDAY=29"
    expect(nextOccurrence(d("2020-02-29T09:00:00Z"), rule, "UTC", d("2025-01-01T00:00:00Z"))).toEqual(found("2028-02-29T09:00:00Z"))
    expect(within(200, () => nextOccurrence(d("2020-02-29T09:00:00Z"), rule, "UTC", d("2096-03-01T00:00:00Z")))).toEqual(found("2104-02-29T09:00:00Z"))
    // the same gap seen day by day and hour by hour
    expect(within(200, () => nextOccurrence(d("2096-02-29T09:00:00Z"), "FREQ=DAILY;BYMONTH=2;BYMONTHDAY=29", "UTC", d("2096-03-01T00:00:00Z")))).toEqual(found("2104-02-29T09:00:00Z"))
    expect(within(200, () => nextOccurrence(d("2096-02-29T09:00:00Z"), "FREQ=HOURLY;BYMONTH=2;BYMONTHDAY=29", "UTC", d("2096-03-01T00:00:00Z")))).toEqual(found("2104-02-29T00:00:00Z"))
})

test("a start far in the past is found quickly", () => {
    for (const start of ["0001-01-01T00:00:00Z", "1000-01-01T00:00:00Z"])
        expect(within(200, () => nextOccurrence(d(start), "FREQ=HOURLY", "UTC", d("2027-01-01T00:30:00Z")))).toEqual(found("2027-01-01T01:00:00Z"))
})

test.each([
    ["FREQ=HOURLY;BYMONTH=2;BYMONTHDAY=30", "2027-01-01T09:00:00Z"],
    ["FREQ=DAILY;BYMONTH=2;BYMONTHDAY=30", "2027-01-01T09:00:00Z"],
    ["FREQ=YEARLY;BYMONTH=2;BYMONTHDAY=30", "2027-01-01T09:00:00Z"],
    ["FREQ=YEARLY;BYMONTH=2;BYDAY=5MO;BYMONTHDAY=1", "2027-01-01T09:00:00Z"],
    ["FREQ=MONTHLY;BYMONTHDAY=31;INTERVAL=12", "2027-02-01T09:00:00Z"],
    ["FREQ=HOURLY;BYMONTH=2;BYMONTHDAY=30;COUNT=9999", "0001-01-01T00:00:00Z"],
])("gives up quickly on the never matching %s", (rule, start) => {
    expect(within(200, () => nextOccurrence(d(start), rule, "UTC", d("2027-03-01T00:00:00Z"), true))).toEqual({ status: "gave_up" })
})

// A year holds far more days than a day: the cap has to follow the work done, or a batch of these still blocks for long.
test.each([
    ["FREQ=YEARLY;BYDAY=53MO;BYMONTHDAY=1", "2027-01-01T09:00:00Z"],
    ["FREQ=YEARLY;BYDAY=53MO;BYMONTHDAY=1;COUNT=9999", "0001-01-01T00:00:00Z"],
    ["FREQ=MONTHLY;BYDAY=5MO;BYMONTHDAY=1;COUNT=9999", "0001-01-01T00:00:00Z"],
])("a batch of 100 never matching %s stays quick", (rule, start) => {
    within(2000, () => {
        for (let i = 0; i < 100; i++) expect(nextOccurrence(d(start), rule, "UTC", d("2027-03-01T00:00:00Z"), true)).toEqual({ status: "gave_up" })
    })
}, 120_000)

test("gives up past the year 9999", () => {
    expect(nextOccurrence(d("9999-12-31T23:00:00Z"), "FREQ=DAILY", "UTC", d("9999-12-31T23:00:00Z"))).toEqual({ status: "gave_up" })
})

// The library is the reference for what a supported rule means. Only rules that do match: the library looks at UNTIL on
// matches only, so a rule that never matches runs to the year 9999.
test("gives the same dates as the rrule library for supported rules", () => {
    const parts: Record<string, string[]> = {
        HOURLY: ["", "BYDAY=MO,SA", "BYMONTHDAY=1,-1", "BYMONTH=3"],
        DAILY: ["", "BYDAY=TU,TH", "BYMONTHDAY=15,-2", "BYMONTH=2,12", "BYMONTH=2;BYMONTHDAY=28"],
        WEEKLY: ["", "BYDAY=SU", "BYDAY=MO,WE,SU;WKST=SU", "BYDAY=MO,SU;WKST=MO", "BYMONTH=6", "BYDAY=FR;BYMONTHDAY=13"],
        MONTHLY: ["", "BYMONTHDAY=31", "BYMONTHDAY=1,-1", "BYDAY=2TU", "BYDAY=-1FR", "BYDAY=5MO", "BYDAY=1MO,3MO", "BYDAY=MO", "BYDAY=2TU;BYMONTHDAY=8,9", "BYMONTH=1,2,7", "BYDAY=1MO,MO"],
        YEARLY: ["", "BYMONTH=3", "BYMONTHDAY=10", "BYMONTH=2;BYMONTHDAY=29", "BYMONTH=2;BYMONTHDAY=-1", "BYDAY=2TU", "BYDAY=-1SU", "BYDAY=53TH", "BYMONTH=5;BYDAY=2SU", "BYMONTH=4,9;BYDAY=-2WE", "BYDAY=SA", "BYMONTH=1;BYDAY=MO"],
    }
    const starts = ["2024-02-29T09:30:00Z", "2027-01-31T23:00:00Z", "2026-12-30T00:00:00Z"]
    const mismatches: string[] = []
    let compared = 0
    for (const [freq, variants] of Object.entries(parts))
        for (const variant of variants)
            for (const interval of [1, 2, 5])
                for (const count of [null, 7])
                    for (const s of starts) {
                        const start = d(s)
                        const until = freq === "HOURLY" ? "20280301T000000Z" : "20370101T000000Z"
                        const rule = [`FREQ=${freq}`, variant, interval > 1 ? `INTERVAL=${interval}` : "", count ? `COUNT=${count}` : `UNTIL=${until}`].filter(Boolean).join(";")
                        const reference = new RRule({ ...RRule.parseString(rule), dtstart: start })
                        // from the start, and from far along (the jump over past periods)
                        for (const from of [new Date(start.getTime() - 1000), new Date(start.getTime() + (freq === "HOURLY" ? 60 : 900) * 86_400_000)]) {
                            let after = from
                            for (let i = 0; i < 5; i++) {
                                const want = reference.after(after, false)
                                const got = nextFloating(start, rule, after)
                                compared++
                                const g = got.status === "found" ? got.at.toISOString() : null
                                if (g !== (want?.toISOString() ?? null)) {
                                    mismatches.push(`${rule} from ${s} after ${after.toISOString()}: library ${want?.toISOString() ?? null}, ours ${g ?? got.status}`)
                                    break
                                }
                                if (!want) break
                                after = want
                            }
                        }
                    }
    expect(mismatches.slice(0, 10)).toEqual([])
    expect(compared).toBeGreaterThan(2000)
}, 60_000)

test("only src/rrule.ts uses the rrule library", async () => {
    const users: string[] = []
    for (const dir of ["src", "job", "worker", "scripts", "walkthrough"])
        for await (const file of new Bun.Glob("**/*.{ts,tsx}").scan(`${import.meta.dir}/../${dir}`)) {
            const text = await Bun.file(`${import.meta.dir}/../${dir}/${file}`).text()
            if (/(from\s+|import\(\s*)["']rrule["']/.test(text)) users.push(`${dir}/${file}`)
        }
    expect(users.sort()).toEqual(["src/rrule.test.ts", "src/rrule.ts"])
})
