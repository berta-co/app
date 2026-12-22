// The onboarding's greeting step: the occasions, the two template designs of each and when a greeting next goes out. Pure, so the
// dashboard, its preview page and the server share it (the server's part: src/greetings.ts).

export const GREETING_OCCASIONS = ["christmas", "newyear", "birthday"] as const
export type GreetingOccasion = (typeof GREETING_OCCASIONS)[number]

export const GREETING_DESIGNS = {
    christmas: ["christmas_tree", "christmas_snow"],
    newyear: ["newyear_fireworks", "newyear_toast"],
    birthday: ["birthday_cake", "birthday_balloons"],
} as const
export type GreetingDesign = (typeof GREETING_DESIGNS)[GreetingOccasion][number]

/** The shared object of each design's picture in the Space, `<hash>.avif` (`bun scripts/greeting-images.ts`). */
export const GREETING_IMAGE_HASHES: Record<GreetingDesign, string> = {
    christmas_tree: "9O2ZKhBcaadeJw43",
    christmas_snow: "QVHlpV3fM11Br45S",
    newyear_fireworks: "YcJzKst7KEgrCBBg",
    newyear_toast: "mNcGQRZYQ7yMoZo7",
    birthday_cake: "LBhrqNxCcyMixJ5X",
    birthday_balloons: "6jPwG41ZXYn86MJd",
}
export const greetingImage = (design: GreetingDesign) => ({ hash: GREETING_IMAGE_HASHES[design], type: "avif" as const })

/** The questionnaire's `want` options that bring the greeting step. */
export const GREETING_WANTS = ["birthdays", "holidays"]

/** The default time of each occasion: a holiday's greeting is there first. */
export const GREETING_TIME: Record<GreetingOccasion, string> = { christmas: "00:00", newyear: "00:00", birthday: "09:00" }

const FIXED = { christmas: { month: 12, day: 25 }, newyear: { month: 1, day: 1 } } as const

/** The occasion to suggest, from the `want` answers and the user's local time (`YYYY-MM-DDTHH:mm:ss`): in December a holiday greeter gets the coming holiday. */
export function suggestOccasion(want: string[], localNow: string): GreetingOccasion {
    const month = Number(localNow.slice(5, 7))
    const day = Number(localNow.slice(8, 10))
    if (want.includes("holidays") && month === 12) return day < 25 ? "christmas" : "newyear"
    return want.includes("birthdays") ? "birthday" : "christmas"
}

const pad = (n: number) => String(n).padStart(2, "0")

/**
 * The schedule of a greeting: its next time after `localNow`, then every year. `month` and `day` are a birthday's. A 29 February
 * birthday goes out on the last day of February. Null when the time or the date is not valid.
 */
export function greetingWhen(occasion: GreetingOccasion, when: { time: string; month?: number; day?: number }, localNow: string): { dtstart: string; rrule: string } | null {
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(when.time)) return null
    const { month, day } = occasion === "birthday" ? when : FIXED[occasion]
    // 2028 is a leap year, so 29 February passes.
    if (!month || !day || !Number.isInteger(month) || !Number.isInteger(day) || month > 12 || day > new Date(Date.UTC(2028, month, 0)).getUTCDate()) return null
    const leap = month === 2 && day === 29
    const on = (year: number) => `${year}-${pad(month)}-${pad(leap ? new Date(Date.UTC(year, 2, 0)).getUTCDate() : day)}T${when.time}:00`
    const year = Number(localNow.slice(0, 4))
    return { dtstart: on(year) > localNow ? on(year) : on(year + 1), rrule: `FREQ=YEARLY;BYMONTH=${month};BYMONTHDAY=${leap ? -1 : day}` }
}

/** The local wall-clock time of `now` in `timezone`, as `YYYY-MM-DDTHH:mm:ss`. */
export const localTime = (timezone: string, now = new Date()): string =>
    new Intl.DateTimeFormat("sv-SE", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" }).format(now).replace(" ", "T")
