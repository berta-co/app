// The onboarding's greeting step, for who wants birthday or holiday greetings: occasion, target (a group, suggested, or a person),
// a template written for that occasion and target, time. The server keeps the occasion and the template as they are picked (the
// Google import leaves the page while the target is picked); the whole step can be left for the dashboard.
import { useEffect, useState } from "hono/jsx/dom"
import { GREETING_DESIGNS, GREETING_OCCASIONS, GREETING_TIME, type GreetingDesign, type GreetingOccasion } from "../../greeting-options"
import { CONTACT_NAME_MAX, MESSAGE_MAX } from "../../limits"
import { env } from "../env"
import { tr } from "../i18n"
import { errorCode, type FetchedGroup, type GreetingData, type OnboardingProps } from "../onboarding-api"
import { PlaceholderEditor } from "./PlaceholderEditor"
import { WaBubble } from "./WaBubble"

type View = "occasion" | "target" | "groups" | "people" | "design" | "when"

const fill = (body: string, name: string) => body.replaceAll("{{first_name}}", name).replaceAll("{{full_name}}", name)
const value = (e: Event) => (e.target as HTMLInputElement | HTMLSelectElement).value

/** `done`: the server already counts the step as passed (the host keeps this screen until Continue). */
export function OnboardingGreeting({ api, onAdvance, done }: OnboardingProps & { done?: boolean }) {
    const t = tr().dash.onboarding.greeting
    const locale = tr().locale
    const [data, setData] = useState<GreetingData | null>(null)
    const [back, setBack] = useState<View | null>(null)
    const [contact, setContact] = useState<number | null>(null)
    /** The tokens of the ticked groups, and their ids once imported (on Next). */
    const [ticked, setTicked] = useState<string[]>([])
    const [groupIds, setGroupIds] = useState<number[]>([])
    const [chosenTarget, setToGroup] = useState<boolean | null>(null)
    const [found, setFound] = useState<FetchedGroup[] | null>(null)
    const [adding, setAdding] = useState(false)
    const [time, setTime] = useState("")
    const [month, setMonth] = useState(0)
    const [day, setDay] = useState(0)
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState("")
    const [sent, setSent] = useState("")
    const [count, setCount] = useState(1)
    /** The user's wording, for the design and target it was written for. */
    const [edit, setEdit] = useState<{ for: string; text: string } | null>(null)
    const [skipping, setSkipping] = useState(false)

    const fail = (e: unknown) => {
        const code = errorCode(e)
        // The server's step is no longer this one (scheduled in another tab, say): the host fetches it.
        if (code === "not_greeting" || code === "already") return onAdvance()
        setError(t.errors[code] ?? t.errors.unavailable!)
    }
    const load = () => api.greeting().then(setData, fail)
    /** One action: buttons wait, then the choices are read again. */
    const act = async (f: () => Promise<unknown>) => {
        setBusy(true)
        setError("")
        try {
            await f()
        } catch (e) {
            fail(e)
        }
        setBusy(false)
    }
    useEffect(() => void (done || load()), [])
    // `skipping`: the server may say "done" before the call returns, which must not show the success screen.
    const skip = () =>
        act(async () => {
            setSkipping(true)
            try {
                await api.skipGreeting()
            } catch (e) {
                setSkipping(false)
                throw e
            }
            onAdvance()
        })
    const skipButton = <button type="button" class="onb-link" disabled={busy} onClick={skip}>{t.skip}</button>
    const loadGroups = () => act(async () => setFound((await api.fetchGroups()).groups))
    // The groups screen lists them all as soon as it opens.
    useEffect(() => void (back === "groups" && !found && loadGroups()), [back])

    if ((sent || done) && !skipping) {
        const [date, at] = sent.split("T")
        return (
            <section class="onb-step">
                <p class="onb-sent" role="status">{t.scheduled}</p>
                {count > 1 && <p class="muted">{t.scheduledCount(count, chosenTarget === true)}</p>}
                {date && <p class="muted">{t.goesOut(new Date(`${date}T00:00:00Z`).toLocaleDateString(locale, { dateStyle: "long", timeZone: "UTC" }), at!.slice(0, 5))}</p>}
                <button type="button" class="onb-primary" onClick={onAdvance}>{t.continue}</button>
            </section>
        )
    }
    if (!data) return <section class="onb-step">{error && <p class="onb-error" role="alert">{error}</p>}{skipButton}</section>

    const { occasion, design } = data
    // Imported contacts all get a holiday greeting; a birthday is one person's. With some imported, people is the target.
    const bulk = occasion !== "birthday" && data.imported.length > 0
    const toGroup = chosenTarget ?? !bulk
    const people = bulk ? data.contacts.filter((c) => data.imported.includes(c.contact_id)) : data.contacts.filter((c) => c.contact_id === contact)
    const picked = toGroup ? groupIds.length > 0 : people.length > 0
    /** The template's text as it goes out: a group's has no name. */
    const text = (d: GreetingDesign, body = toGroup ? t.templates[d]!.groupBody : t.templates[d]!.body) => (!toGroup && people[0] ? fill(body, people[0].first_name) : !toGroup ? t.templates[d]!.groupBody : body)
    // A reload (or the Google import coming back) asks for the target again: only the server's choices survive it.
    const view: View = back ?? (!occasion ? "occasion" : bulk ? "people" : "target")
    const go = (to: View | null) => {
        setError("")
        setBack(to)
    }
    const backButton = (to: View) => <button type="button" class="onb-link" disabled={busy} onClick={() => go(to)}>{t.back}</button>
    const errorText = error && <p class="onb-error" role="alert">{error}</p>

    if (view === "occasion") {
        const list = [data.suggested, ...GREETING_OCCASIONS.filter((o) => o !== data.suggested)]
        const choose = (o: GreetingOccasion) =>
            act(async () => {
                await api.chooseOccasion(o)
                await load()
                setTime("")
                go("target")
            })
        return (
            <section class="onb-step">
                <h1>{t.title}</h1>
                <p class="muted">{t.occasionTitle}</p>
                {list.map((o) => (
                    <button type="button" key={o} class={o === data.suggested ? "onb-choice onb-suggested" : "onb-choice"} disabled={busy} onClick={() => choose(o)}>
                        <img src={env().assets.greetings[GREETING_DESIGNS[o][0]]} alt="" width="56" height="56" />
                        <span>{t.occasions[o]}</span>
                        {o === data.suggested && <span class="onb-badge">{t.suggested}</span>}
                    </button>
                ))}
                {errorText}
                {skipButton}
            </section>
        )
    }

    // A birthday is as often for a person as for a group: both are suggested.
    const bigChoice = (group: boolean, label: string, to: View) => (
        <button type="button" class={group || occasion === "birthday" ? "onb-choice onb-suggested" : "onb-choice"} onClick={() => (setToGroup(group), go(to))}>
            <span>{label}</span>
            {(group || occasion === "birthday") && <span class="onb-badge">{t.suggested}</span>}
        </button>
    )

    if (view === "target") {
        return (
            <section class="onb-step">
                <h1>{t.contactTitle}</h1>
                {bigChoice(true, t.toGroup, "groups")}
                {bigChoice(false, t.toPerson, "people")}
                {backButton("occasion")}
                {skipButton}
            </section>
        )
    }

    if (view === "groups") {
        const room = data.groupRoom
        const isNew = (token: string) => found?.find((g) => g.token === token)?.group_id == null
        const full = ticked.filter(isNew).length >= room
        const toggle = (token: string) => {
            setGroupIds([])
            setTicked(ticked.includes(token) ? ticked.filter((x) => x !== token) : [...ticked, token])
        }
        const next = () =>
            act(async () => {
                setGroupIds((await api.addGroups(ticked)).group_ids)
                await load()
                setToGroup(true)
                go("design")
            })
        return (
            <section class="onb-step">
                <h1>{t.pickGroup}</h1>
                {!found && !error && <p class="muted" role="status">{t.loadingGroups}</p>}
                {found && found.length === 0 && <p class="muted">{t.noGroups}</p>}
                {found && found.length > 0 && (
                    <fieldset class="onb-contacts">
                        <legend>{t.pickSeveral}</legend>
                        {found.map((g) => (
                            <label key={g.token} class="survey-choice">
                                <input type="checkbox" checked={ticked.includes(g.token)} disabled={busy || (full && !ticked.includes(g.token) && g.group_id == null)} onChange={() => toggle(g.token)} />
                                <span><bdi>{g.name}</bdi></span>
                            </label>
                        ))}
                    </fieldset>
                )}
                {full && <p class="muted small">{t.groupLimit(room)}</p>}
                {errorText}
                {!found && error && <button type="button" class="onb-secondary" disabled={busy} onClick={loadGroups}>{tr().dash.onboarding.pair.retry}</button>}
                {found && found.length > 0 && <button type="button" class="onb-primary" disabled={busy || !ticked.length} aria-busy={busy ? "true" : undefined} onClick={next}>{t.next}</button>}
                {backButton("target")}
                {skipButton}
            </section>
        )
    }

    if (view === "people") {
        const showForm = !bulk && (adding || data.contacts.length === 0)
        const submit = (e: Event) => {
            e.preventDefault()
            const f = (e.currentTarget as HTMLFormElement).elements as unknown as Record<string, HTMLInputElement>
            void act(async () => {
                const added = await api.addContact({ first_name: f.first_name!.value, last_name: f.last_name!.value, phone: f.phone!.value })
                await load()
                setContact(added.contact_id)
                setAdding(false)
                go("design")
            })
        }
        return (
            <section class="onb-step">
                <h1>{t.contactTitle}</h1>
                {bulk ? (
                    <>
                        <p>{t.allImported(people.length)}</p>
                        <ul class="onb-contacts onb-all">
                            {people.map((c) => <li key={c.contact_id}><bdi>{c.name}</bdi> <span class="muted" dir="ltr">+{c.phone}</span></li>)}
                        </ul>
                        {people.length > data.credits && <p class="onb-wait">{t.fewCredits(data.credits)}</p>}
                        <button type="button" class="onb-secondary" disabled={busy} onClick={() => act(async () => (await api.importGoogle(), await load()))}>{t.google}</button>
                    </>
                ) : (
                    <>
                {data.contacts.length > 0 && (
                    <fieldset class="onb-contacts">
                        <legend>{t.pickContact}</legend>
                        {data.contacts.map((c) => (
                            <label key={c.contact_id} class="survey-choice">
                                <input type="radio" name="contact" value={String(c.contact_id)} checked={c.contact_id === contact} onChange={() => setContact(c.contact_id)} />
                                <span>{c.name}</span>
                                <span class="muted" dir="ltr">+{c.phone}</span>
                            </label>
                        ))}
                    </fieldset>
                )}
                {showForm ? (
                    <form class="onb-form" onSubmit={submit}>
                        <label class="onb-field">{t.firstName}<input name="first_name" required maxlength={CONTACT_NAME_MAX} autocomplete="off" /></label>
                        <label class="onb-field">{t.lastName}<input name="last_name" maxlength={CONTACT_NAME_MAX} autocomplete="off" /></label>
                        <label class="onb-field">{t.phone}<input name="phone" type="tel" dir="ltr" required placeholder={tr().dash.onboarding.pair.phonePlaceholder} autocomplete="off" /></label>
                        <button type="submit" class={data.contacts.length ? "onb-secondary" : "onb-primary"} disabled={busy}>{t.add}</button>
                    </form>
                ) : (
                    <button type="button" class="onb-secondary" onClick={() => setAdding(true)}>{t.addContact}</button>
                )}
                <button type="button" class="onb-secondary" disabled={busy} onClick={() => act(async () => (await api.importGoogle(), await load()))}>{t.google}</button>
                    </>
                )}
                {errorText}
                {data.contacts.length > 0 && <button type="button" class="onb-primary" disabled={busy || !people.length} onClick={() => (setToGroup(false), go("design"))}>{t.next}</button>}
                {backButton("target")}
                {skipButton}
            </section>
        )
    }

    if (view === "design") {
        const choose = (d: GreetingDesign) =>
            act(async () => {
                await api.chooseDesign(d)
                await load()
                go("when")
            })
        return (
            <section class="onb-step">
                <h1>{t.templateTitle}</h1>
                {GREETING_DESIGNS[occasion!].map((d) => (
                    <button type="button" key={d} class="onb-design" aria-label={t.templates[d]!.name} aria-pressed={d === design ? "true" : "false"} disabled={busy} onClick={() => choose(d)}>
                        <WaBubble body={text(d)} image_url={env().assets.greetings[d]} time={GREETING_TIME[occasion!]} footer={data.footer} />
                    </button>
                ))}
                {errorText}
                {backButton(toGroup ? "groups" : "people")}
                {skipButton}
            </section>
        )
    }

    const birthday = occasion === "birthday"
    const at = time || GREETING_TIME[occasion!]
    const original = toGroup ? t.templates[design!]!.groupBody : t.templates[design!]!.body
    const editKey = `${design}:${toGroup}`
    const message = edit?.for === editKey ? edit.text : original
    const submit = (e: Event) => {
        e.preventDefault()
        void act(async () => {
            const r = await api.scheduleGreeting({ ...(toGroup ? { group_ids: groupIds } : { contact_ids: people.map((c) => c.contact_id) }), time: at, ...(birthday ? { month, day } : {}), ...(message === original ? {} : { body: message }) })
            setCount(r.count)
            setSent(r.dtstart)
        })
    }
    const months = Array.from({ length: 12 }, (_, i) => new Date(Date.UTC(2028, i, 1)).toLocaleDateString(locale, { month: "long", timeZone: "UTC" }))
    return (
        <section class="onb-step">
            <h1>{t.whenTitle}</h1>
            <WaBubble body={text(design!, message)} image_url={env().assets.greetings[design!]} time={at} footer={data.footer} />
            <form class="onb-form" onSubmit={submit}>
                {birthday && (
                    <fieldset class="onb-date">
                        <legend>{t.birthday}</legend>
                        <label class="onb-field">
                            {t.month}
                            <select required onChange={(e: Event) => (setMonth(Number(value(e))), setDay(0))}>
                                <option value="" selected={!month}></option>
                                {months.map((name, i) => <option key={name} value={String(i + 1)} selected={month === i + 1}>{name}</option>)}
                            </select>
                        </label>
                        <label class="onb-field">
                            {t.day}
                            <select required onChange={(e: Event) => setDay(Number(value(e)))}>
                                <option value="" selected={!day}></option>
                                {Array.from({ length: month ? new Date(Date.UTC(2028, month, 0)).getUTCDate() : 31 }, (_, i) => <option key={i} value={String(i + 1)} selected={day === i + 1}>{i + 1}</option>)}
                            </select>
                        </label>
                    </fieldset>
                )}
                <div class="onb-field">
                    <span aria-hidden="true">{t.message}</span>
                    <PlaceholderEditor label={t.message} value={message} rows={4} maxlength={MESSAGE_MAX} onChange={(text) => setEdit({ for: editKey, text })} />
                </div>
                <label class="onb-field">{t.time}<input type="time" required value={at} onInput={(e: Event) => setTime(value(e))} /></label>
                <p class="muted small">{t.yearly}</p>
                {errorText}
                <button type="submit" class="onb-primary" disabled={busy || !picked || !message.trim()} aria-busy={busy ? "true" : undefined}>{t.schedule}</button>
            </form>
            {backButton("design")}
            {skipButton}
        </section>
    )
}
