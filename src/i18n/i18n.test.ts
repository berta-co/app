import { expect, test } from "bun:test"
import { en } from "./en"
import { es } from "./es"
import { he } from "./he"
import { pt } from "./pt"
import { LANGS, langs, pickLang, splitLangPath } from "./langs"
import { RUN_LATE_MS } from "../limits"

const shape = (v: unknown): unknown => (v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, shape(x)])) : typeof v)

test("every language has the same keys, with the same kinds of values", () => {
    expect(shape(he)).toEqual(shape(en))
    expect(shape(es)).toEqual(shape(en))
    expect(shape(pt)).toEqual(shape(en))
    expect(LANGS.sort()).toEqual(["en", "es", "he", "pt"])
})

test("the payment message says where paused schedules are resumed", () => {
    for (const l of Object.values(langs)) expect(l.dash.usage.payOk).toContain(l.dash.tabs.scheduling)
})

test("directions", () => {
    expect([en.dir, he.dir, es.dir, pt.dir]).toEqual(["ltr", "rtl", "ltr", "ltr"])
})

test("pickLang: cookie, then Accept-Language, then English", () => {
    expect(pickLang("he", "en")).toBe("he")
    expect(pickLang(undefined, "he-IL,he;q=0.9,en;q=0.8")).toBe("he")
    expect(pickLang(undefined, "es-MX,es;q=0.9,en;q=0.8")).toBe("es")
    expect(pickLang(undefined, "pt-BR,pt;q=0.9,en;q=0.8")).toBe("pt")
    expect(pickLang("xx", "fr, en")).toBe("en")
    expect(pickLang(undefined, undefined)).toBe("en")
})

test("splitLangPath", () => {
    expect(splitLangPath("/he/dash")).toEqual({ lang: "he", rest: "/dash" })
    expect(splitLangPath("/en")).toEqual({ lang: "en", rest: "/" })
    expect(splitLangPath("/api/x")).toEqual({ lang: null, rest: "/api/x" })
    expect(splitLangPath("/fr/dash")).toEqual({ lang: null, rest: "/fr/dash" })
})

test("describe renders the common rules in every language", () => {
    const d = (l: keyof typeof langs, rrule: string) => langs[l].dash.scheduling.describe(rrule, "2026-03-03T09:00:00", "FALLBACK")
    expect(d("en", "FREQ=YEARLY;BYMONTH=3;BYMONTHDAY=3")).toBe("Every year on March 3 at 09:00, starting 2026-03-03")
    expect(d("en", "FREQ=DAILY;COUNT=1")).toBe("Once on 2026-03-03 at 09:00")
    expect(d("he", "FREQ=DAILY;COUNT=1")).toContain("2026-03-03")
    expect(d("he", "FREQ=WEEKLY;BYDAY=WE")).toContain("כל שבוע")
    expect(d("en", "FREQ=MONTHLY;BYSETPOS=1;BYDAY=MO")).toBe("FALLBACK")
})

test("describe renders ordinal weekdays, the last day and the count", () => {
    const d = (l: keyof typeof langs, rrule: string) => langs[l].dash.scheduling.describe(rrule, "2026-12-08T09:00:00", "FALLBACK")
    const tail = " at 09:00, starting 2026-12-08"
    expect(d("en", "FREQ=MONTHLY;BYDAY=2TU")).toBe(`Every month on the second Tuesday${tail}`)
    expect(d("en", "FREQ=MONTHLY;INTERVAL=3;BYDAY=-1FR")).toBe(`Every 3 months on the last Friday${tail}`)
    expect(d("en", "FREQ=MONTHLY;BYMONTHDAY=-1")).toBe(`Every month on the last day${tail}`)
    expect(d("en", "FREQ=YEARLY;BYMONTH=5;BYDAY=2SU")).toBe(`Every year on the second Sunday of May${tail}`)
    expect(d("en", "FREQ=YEARLY;BYMONTH=2;BYMONTHDAY=-1")).toBe(`Every year on the last day of February${tail}`)
    expect(d("en", "FREQ=WEEKLY;BYDAY=MO;COUNT=4")).toBe("Every week on Monday at 09:00, starting 2026-12-08, 4 times")
    expect(d("he", "FREQ=MONTHLY;BYDAY=2TU")).toBe("כל חודש ביום שלישי השני בחודש בשעה 09:00, החל מ-2026-12-08")
    expect(d("he", "FREQ=MONTHLY;BYMONTHDAY=-1")).toBe("כל חודש ביום האחרון בחודש בשעה 09:00, החל מ-2026-12-08")
    expect(d("he", "FREQ=YEARLY;BYMONTH=5;BYDAY=2SU")).toBe("כל שנה ביום ראשון השני של מאי בשעה 09:00, החל מ-2026-12-08")
    expect(d("he", "FREQ=YEARLY;BYMONTH=2;BYMONTHDAY=-1")).toBe("כל שנה ביום האחרון של פברואר בשעה 09:00, החל מ-2026-12-08")
    expect(d("he", "FREQ=WEEKLY;BYDAY=MO;COUNT=4")).toEndWith(", 4 פעמים")
    // what the sentence cannot say stays the server's description
    for (const r of ["FREQ=WEEKLY;BYDAY=2TU", "FREQ=YEARLY;BYDAY=2TU", "FREQ=MONTHLY;BYDAY=5TU", "FREQ=MONTHLY;BYDAY=1MO,3MO", "FREQ=MONTHLY;BYMONTHDAY=-2", "FREQ=MONTHLY;BYMONTHDAY=1,-1", "FREQ=DAILY;BYMONTHDAY=-1", "FREQ=MONTHLY;BYDAY=2TU;BYMONTHDAY=3", "FREQ=DAILY;BYDAY=MO", "FREQ=WEEKLY;BYMONTH=6", "FREQ=MONTHLY;BYDAY=MO", "FREQ=MONTHLY;BYMONTH=6", "FREQ=YEARLY;BYDAY=MO", "FREQ=YEARLY;BYMONTHDAY=10", "FREQ=HOURLY;BYMONTH=3", "FREQ=DAILY;BYMONTH=13"])
        expect(d("en", r)).toBe("FALLBACK")
})

test("describe renders hourly rules and an end date", () => {
    const d = (l: keyof typeof langs, rrule: string) => langs[l].dash.scheduling.describe(rrule, "2026-12-08T09:00:00", "FALLBACK")
    expect(d("en", "FREQ=HOURLY")).toBe("Every hour, starting 2026-12-08 at 09:00")
    expect(d("en", "FREQ=HOURLY;INTERVAL=2;COUNT=5")).toBe("Every 2 hours, starting 2026-12-08 at 09:00, 5 times")
    expect(d("en", "FREQ=DAILY;UNTIL=20270301T090000Z")).toBe("Every day at 09:00, starting 2026-12-08, until 2027-03-01")
    expect(d("he", "FREQ=HOURLY")).toBe("כל שעה, החל מ-2026-12-08 בשעה 09:00")
    expect(d("he", "FREQ=HOURLY;INTERVAL=2")).toBe("כל 2 שעות, החל מ-2026-12-08 בשעה 09:00")
    expect(d("he", "FREQ=DAILY;UNTIL=20270301")).toBe("כל יום בשעה 09:00, החל מ-2026-12-08, עד 2027-03-01")
})

test("describe in Spanish: agreement, ordinals, one o'clock", () => {
    const d = (rrule: string, dtstart = "2026-12-08T09:00:00") => es.dash.scheduling.describe(rrule, dtstart, "FALLBACK")
    const tail = " a las 09:00, a partir del 2026-12-08"
    expect(d("FREQ=DAILY;COUNT=1")).toBe("Una vez, el 2026-12-08 a las 09:00")
    expect(d("FREQ=DAILY", "2026-12-08T01:30:00")).toBe("Cada día a la 01:30, a partir del 2026-12-08")
    expect(d("FREQ=DAILY;INTERVAL=3")).toBe(`Cada 3 días${tail}`)
    expect(d("FREQ=WEEKLY;BYDAY=MO,FR")).toBe(`Cada semana el lunes y el viernes${tail}`)
    expect(d("FREQ=MONTHLY;BYMONTHDAY=1,15")).toBe(`Cada mes los días 1 y 15${tail}`)
    expect(d("FREQ=MONTHLY;BYDAY=3TU")).toBe(`Cada mes el tercer martes${tail}`)
    expect(d("FREQ=MONTHLY;INTERVAL=2;BYMONTHDAY=-1")).toBe(`Cada 2 meses el último día${tail}`)
    expect(d("FREQ=YEARLY;BYMONTH=3;BYMONTHDAY=3")).toBe(`Cada año el 3 de marzo${tail}`)
    expect(d("FREQ=YEARLY;BYMONTH=5;BYDAY=2SU")).toBe(`Cada año el segundo domingo de mayo${tail}`)
    expect(d("FREQ=HOURLY;INTERVAL=2;COUNT=5")).toBe("Cada 2 horas, a partir del 2026-12-08 a las 09:00, 5 veces")
    expect(d("FREQ=DAILY;UNTIL=20270301")).toBe(`Cada día${tail}, hasta el 2027-03-01`)
    expect(d("FREQ=MONTHLY;BYDAY=MO")).toBe("FALLBACK")
})

test("Spanish counts agree with one and many", () => {
    expect([es.pages.pricing.addon("contacts", 1), es.pages.pricing.addon("templates", 5)]).toEqual(["+1 contacto", "+5 plantillas"])
    expect([es.dash.scheduling.unit("monthly", 1), es.dash.scheduling.unit("monthly", 2)]).toEqual(["mes", "meses"])
    expect(es.emails.runway.title(1)).toBe("Tus créditos se acabarán en un día aproximadamente")
    expect(es.emails.runway.title(7)).toBe("Tus créditos se acabarán en unos 7 días")
})

// The texts that tell a user what happens to a message (docs/scheduling.md).
test("every language names the three results of a message", () => {
    for (const l of [en, he, es, pt]) expect(Object.keys(l.dash.analytics.statuses)).toEqual(["sent", "failed", "missed"])
    expect(en.dash.analytics.statuses.missed).toBe("Missed")
    expect(es.dash.analytics.statuses.missed).toBe("Perdido")
    expect(he.dash.analytics.statuses.missed).toBe("הוחמצה")
    expect(pt.dash.analytics.statuses.missed).toBe("Perdida")
})

test("the guide says how late a message may be sent, and that it is then missed", () => {
    expect(RUN_LATE_MS).toBe(3600_000) // the words below say one hour
    for (const [l, hour] of [[en, "1 hour"], [es, "1 hora"], [he, "שעה אחת"], [pt, "1 hora"]] as const) {
        const html = l.pages.guide.sections.scheduling.html
        expect(html).toContain(`<b>${l.dash.analytics.statuses.missed}</b>`)
        expect(html).toContain(hour)
    }
})

test("running out of credits: the user resumes the schedules", () => {
    const texts = (l: typeof en) => [l.emails.outOfCredits.text, l.emails.outOfCredits.resume, l.dash.usage.outOfCredits, l.pages.guide.sections.usage.html].join("\n")
    expect(en.emails.outOfCredits.resume).toContain("Add credits, then resume your schedules in the dashboard")
    for (const [l, automatic] of [[en, /automatically|they resume/i], [es, /automáticamente|y se reanudan/i], [he, /אוטומטית|והם ממשיכים/], [pt, /automaticamente|e voltam/i]] as const) expect(texts(l)).not.toMatch(automatic)
})

test("describe in Portuguese: gender, ordinals, one o'clock", () => {
    const d = (rrule: string, dtstart = "2026-12-08T09:00:00") => pt.dash.scheduling.describe(rrule, dtstart, "FALLBACK")
    const tail = " às 09:00, a partir de 2026-12-08"
    expect(d("FREQ=DAILY;COUNT=1")).toBe("Uma vez, em 2026-12-08 às 09:00")
    expect(d("FREQ=DAILY", "2026-12-08T01:30:00")).toBe("Todo dia à 01:30, a partir de 2026-12-08")
    expect(d("FREQ=DAILY;INTERVAL=3")).toBe(`A cada 3 dias${tail}`)
    expect(d("FREQ=WEEKLY;BYDAY=MO,SU")).toBe(`Toda semana, na segunda-feira e no domingo${tail}`)
    expect(d("FREQ=MONTHLY;BYMONTHDAY=1,15")).toBe(`Todo mês, nos dias 1 e 15${tail}`)
    expect(d("FREQ=MONTHLY;BYDAY=3TU")).toBe(`Todo mês, na terceira terça-feira${tail}`)
    expect(d("FREQ=MONTHLY;INTERVAL=2;BYMONTHDAY=-1")).toBe(`A cada 2 meses, no último dia${tail}`)
    expect(d("FREQ=YEARLY;BYMONTH=3;BYMONTHDAY=3")).toBe(`Todo ano, em 3 de março${tail}`)
    expect(d("FREQ=YEARLY;BYMONTH=5;BYDAY=2SU")).toBe(`Todo ano, no segundo domingo de maio${tail}`)
    expect(d("FREQ=HOURLY;INTERVAL=2;COUNT=5")).toBe("A cada 2 horas, a partir de 2026-12-08 às 09:00, 5 vezes")
    expect(d("FREQ=DAILY;UNTIL=20270301")).toBe(`Todo dia${tail}, até 2027-03-01`)
    expect(d("FREQ=MONTHLY;BYDAY=MO")).toBe("FALLBACK")
})

test("Portuguese counts agree with one and many", () => {
    expect([pt.pages.pricing.addon("contacts", 1), pt.pages.pricing.addon("templates", 5)]).toEqual(["+1 contato", "+5 modelos"])
    expect([pt.dash.scheduling.unit("monthly", 1), pt.dash.scheduling.unit("monthly", 2)]).toEqual(["mês", "meses"])
    expect(pt.emails.runway.title(1)).toBe("Seus créditos vão acabar em cerca de um dia")
    expect(pt.emails.runway.title(7)).toBe("Seus créditos vão acabar em cerca de 7 dias")
})
