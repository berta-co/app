import { Check, User, UsersRound } from "lucide"
import { useState } from "hono/jsx/dom"
import { ApiError, api, unwrap } from "../api"
import { DAY_CODES, names } from "../../i18n/rrule-text"
import {
    FREQ_ORDER, PATTERNS, REPEATS, buildSchedule, canToggle, defaultDraft, draftOf, editedTiming, freqOf, inListOrder, monthDays, normalizeDraft, skipNote,
    type Built, type Draft, type Edited, type Pattern, type Repeat,
} from "../schedule-view"
import { useReadOnly } from "../read-only"
import { tr } from "../i18n"
import { stores, type Schedule } from "../stores"
import { ask } from "./Confirm"
import { Icon } from "./Icon"
import { EditButton } from "./EditButton"
import { TrashButton } from "./TrashButton"
import { Destination, useBatches } from "./PreviewGrid"
import { WaBubble } from "./WaBubble"
import { MAX_COUNT, MAX_INTERVAL, SCHEDULE_TITLE_MAX } from "../../limits"
import { Status, useStatus } from "./Status"
import type { Note } from "../status"

/** The API routes of one stored schedule: a contact's and a group's have their own. */
const routes = (s: Schedule) => {
    if (s.kind === "group") {
        const param = { id: String(s.group_schedule_id) }
        return {
            setActive: (active: boolean) => api["group-schedule"][":id"].active.$put({ param, json: { active } }),
            remove: () => api["group-schedule"][":id"].$delete({ param }),
        }
    }
    const param = { id: String(s.schedule_id) }
    return {
        setActive: (active: boolean) => api.schedule[":id"].active.$put({ param, json: { active } }),
        remove: () => api.schedule[":id"].$delete({ param }),
    }
}

const explain = (e: unknown) => {
    const t = tr()
    const errors: Record<string, string> = { limit: t.dash.scheduling.limit, invalid: t.dash.scheduling.invalid, not_found: t.dash.scheduling.notFound, device_not_paired: t.dash.scheduling.notPaired, recipient_opted_out: t.dash.scheduling.recipientOptedOut }
    return e instanceof ApiError ? (errors[e.code] ?? t.common.somethingWrong) : t.common.somethingWrong
}

type Patch = (p: Partial<Draft>) => void
const value = (e: Event) => (e.target as HTMLInputElement | HTMLSelectElement).value

/** A select without a visible label of its own: `label` names it for screen readers, `name` for walkthrough scripts. */
function Pick({ label, name, value: chosen, options, onPick }: { label: string; name?: string; value: string | number; options: [string | number, string][]; onPick: (v: string) => void }) {
    return (
        <select aria-label={label} name={name} onChange={(e: Event) => onPick(value(e))}>
            {options.map(([v, text]) => <option key={v} value={v} selected={v === chosen}>{text}</option>)}
        </select>
    )
}

/** The "when" cell: the fields the chosen frequency needs, and the time. */
function When({ d, set }: { d: Draft; set: Patch }) {
    const t = tr()
    const s = t.dash.scheduling
    const n = names(t.locale)
    const byMonth = d.freq === "monthly" || d.freq === "yearly"
    const ordinal = byMonth && d.pattern !== "day"
    const lastDate = d.freq === "yearly" ? monthDays(d.month) : 31
    const pattern = <Pick key="pattern" label={s.which} value={d.pattern} options={PATTERNS.map((p) => [p, s.patterns[p]])} onPick={(v) => set({ pattern: v as Pattern })} />
    const weekday = <Pick key="weekday" label={s.weekday} value={d.weekday} options={DAY_CODES.map((code, i) => [i, n.weekday(code)])} onPick={(v) => set({ weekday: Number(v) })} />
    return (
        <div class="f-group">
            {d.freq === "once" && <input key="date" type="date" aria-label={s.date} value={d.date} required dir="ltr" onInput={(e: Event) => set({ date: value(e) })} />}
            {d.freq === "yearly" && <Pick key="month" name="month" label={s.month} value={d.month} options={Array.from({ length: 12 }, (_, i) => [i + 1, n.month(i + 1)])} onPick={(v) => set({ month: Number(v) })} />}
            {d.freq === "weekly" && weekday}
            {ordinal && (s.ordinalAfterWeekday ? [weekday, pattern] : [pattern, weekday])}
            {byMonth && !ordinal && pattern}
            {byMonth && !ordinal && (
                <Pick key="day" name="day" label={s.dayOfMonth} value={d.day} options={[...Array.from({ length: lastDate }, (_, i): [number, string] => [i + 1, String(i + 1)]), [-1, s.lastDay]]} onPick={(v) => set({ day: Number(v) })} />
            )}
            <input key="time" class="f-time" type="time" aria-label={s.time} value={d.time} required dir="ltr" onInput={(e: Event) => set({ time: value(e) })} />
        </div>
    )
}

/** When the first message goes out, or why none will. */
function Preview({ built }: { built: Built }) {
    const t = tr()
    const s = t.dash.scheduling
    if ("error" in built) return <div class="sched-preview bad" aria-live="polite">{s.previewErrors[built.error]}</div>
    // The time is the user's wall clock, so it is formatted as it is.
    const format = new Intl.DateTimeFormat(t.locale, { weekday: "short", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: "UTC" })
    return (
        <div class="sched-preview" aria-live="polite">
            {s.firstMessage}: <strong>{format.format(new Date(`${built.dtstart}Z`))}</strong>
        </div>
    )
}

/** The new-schedule form, or the form that edits `editing`: filled in from it, and closed by `onClose`. */
function ScheduleForm({ note, editing, onClose }: { note: Note; editing?: Schedule; onClose?: () => void }) {
    const t = tr()
    const s = t.dash.scheduling
    // An edited schedule's own device stays in the list even when unpaired: picking another is the user's choice.
    const devices = (stores.devices.use().data ?? []).filter((x) => x.paired || x.device_id === editing?.device_id)
    const contacts = stores.contacts.use().data ?? []
    // A new schedule offers the groups of paired devices; an edited one also its own.
    const groups = (stores.groups.use().data ?? []).filter((g) => devices.some((x) => x.device_id === g.device_id))
    const templates = stores.templates.use().data ?? []
    const zone = stores.me.use().data?.timezone ?? "UTC"
    // The timing as stored; null for a new schedule, and for a rule the form cannot express (its timing is then locked).
    const [initial] = useState<Draft | null>(() => (editing ? draftOf(editing, zone, new Date()) : null))
    const locked = !!editing && !initial
    const [d, setDraft] = useState<Draft>(() => initial ?? defaultDraft(zone, new Date()))
    const [title, setTitle] = useState(editing?.title ?? "")
    const [removalLink, setRemovalLink] = useState(editing?.kind === "contact" && editing.removal_link)
    const [chosen, setChosen] = useState({
        template: editing?.template_id ?? 0,
        contact: editing?.kind === "contact" ? editing.contact_id : 0,
        group: editing?.kind === "group" ? editing.group_id : 0,
        device: editing?.device_id ?? 0,
    })
    // Who receives it; until picked, contacts if there are any. A stored schedule keeps its kind.
    const [picked, setKind] = useState<Schedule["kind"] | null>(editing?.kind ?? null)
    const set: Patch = (p) => setDraft((old) => normalizeDraft({ ...old, ...p }))

    // Nothing chosen yet, or the chosen one was deleted: the first.
    const template = templates.find((x) => x.template_id === chosen.template) ?? templates[0]
    const contact = contacts.find((x) => x.contact_id === chosen.contact) ?? contacts[0]
    const device = devices.find((x) => x.device_id === chosen.device) ?? devices[0]
    const kind = picked ?? (contacts.length || !groups.length ? "contact" : "group")
    const group = groups.find((x) => x.group_id === chosen.group) ?? groups[0]
    if (!template || (!contact && !group)) return <p class="muted">{s.needMore}</p>
    if (!device) return <p class="muted">{s.notPaired}</p> // every device is logged out
    const target = kind === "contact" ? contact : group

    /** What the timing fields come to now. */
    const timing = (): Built | Edited => (editing ? editedTiming(editing, initial, locked ? null : d, zone, new Date()) : buildSchedule(d, zone, new Date()))
    const built = timing()
    const kept = "changed" in built && !built.changed
    const once = d.freq === "once"
    const skip = locked ? null : skipNote(d)

    const submit = async (e: Event) => {
        e.preventDefault()
        // Built again: time has passed since the preview was drawn.
        const now = timing()
        if ("error" in now) return note(s.previewErrors[now.error])
        if (!target) return
        note(editing ? t.common.saving : t.common.adding)
        const common = { title, template_id: template.template_id, dtstart: now.dtstart, rrule: now.rrule }
        const save = () => {
            if (kind === "group") {
                const json = { ...common, group_id: group!.group_id }
                return editing?.kind === "group" ? api["group-schedule"][":id"].$put({ param: { id: String(editing.group_schedule_id) }, json }) : api["group-schedule"].$post({ json })
            }
            const json = { ...common, device_id: device.device_id, contact_id: contact!.contact_id, removal_link: removalLink }
            return editing?.kind === "contact" ? api.schedule[":id"].$put({ param: { id: String(editing.schedule_id) }, json }) : api.schedule.$post({ json })
        }
        try {
            await unwrap(await save())
            if (!editing) {
                setTitle("")
                setRemovalLink(false)
                set({ interval: "1", count: "" })
            }
            note(editing ? t.common.saved : t.common.added, true)
            onClose?.()
        } catch (err) {
            note(explain(err))
        }
    }
    return (
        <form class="sched-form" onSubmit={submit}>
            <label class="f">
                <span>{s.title}</span>
                <input value={title} placeholder={s.titlePlaceholder} maxlength={SCHEDULE_TITLE_MAX} required onInput={(e: Event) => setTitle(value(e))} />
            </label>
            <div class="f-row">
                <label class="f"><span>{s.template}</span><Pick label={s.template} value={template.template_id} options={templates.map((x) => [x.template_id, x.name])} onPick={(v) => setChosen((c) => ({ ...c, template: Number(v) }))} /></label>
                <div class="f">
                    {/* The switch is the field's label. */}
                    <div class="dest-switch" role="group" aria-label={s.sendTo}>
                        {(["contact", "group"] as const).map((k) => (
                            <button key={k} type="button" name={`to-${k}`} aria-pressed={kind === k ? "true" : "false"} disabled={!!editing && kind !== k} onClick={() => setKind(k)}>
                                <Icon icon={k === "group" ? UsersRound : User} size={14} />{s[k]}
                            </button>
                        ))}
                    </div>
                    {kind === "contact" ? (
                        contact ? <Pick key="contact" name="contact" label={s.contact} value={contact.contact_id} options={contacts.map((x) => [x.contact_id, x.name ?? ""])} onPick={(v) => setChosen((c) => ({ ...c, contact: Number(v) }))} /> : <p class="small">{s.needContact}</p>
                    ) : group ? (
                        <Pick key="group" name="group" label={s.group} value={group.group_id} options={groups.map((x) => [x.group_id, x.name])} onPick={(v) => setChosen((c) => ({ ...c, group: Number(v) }))} />
                    ) : (
                        <p class="small">{s.needGroup}</p>
                    )}
                </div>
                {kind === "contact" ? (
                    <label key="device" class="f"><span>{s.device}</span><Pick label={s.device} value={device.device_id} options={devices.map((x) => [x.device_id, x.name])} onPick={(v) => setChosen((c) => ({ ...c, device: Number(v) }))} /></label>
                ) : (
                    // A group is only reached from the device that is in it.
                    <label key="group-device" class="f"><span>{s.device}</span><select disabled aria-label={s.device}><option>{devices.find((x) => x.device_id === group?.device_id)?.name ?? "—"}</option></select></label>
                )}
            </div>
            {locked ? (
                <div class="f">
                    <span>{s.when}</span>
                    <strong>{s.describe(editing.rrule, editing.dtstart, editing.description)}</strong>
                    <span>{s.timingLocked}</span>
                </div>
            ) : (
                <div class="f-row f-when">
                    <div class="f">
                        <span>{once ? s.repeat : s.every}</span>
                        <div class="f-group f-repeat">
                            {!once && <input key="interval" type="number" min={1} max={MAX_INTERVAL} step={1} required aria-label={s.every} value={d.interval} dir="ltr" onInput={(e: Event) => set({ interval: value(e) })} />}
                            <Pick key="freq" name="freq" label={s.repeat} value={d.freq} options={REPEATS.map((r) => [r, s.unit(r, Number(d.interval) || 1)])} onPick={(v) => set({ freq: v as Repeat })} />
                        </div>
                    </div>
                    <div class="f"><span>{s.when}</span><When d={d} set={set} /></div>
                    {!once && (
                        <label class="f"><span>{s.count}</span><input type="number" min={1} max={MAX_COUNT} step={1} placeholder="∞" value={d.count} dir="ltr" onInput={(e: Event) => set({ count: value(e) })} /></label>
                    )}
                </div>
            )}
            {skip && <p class="muted small">{skip === "months" ? s.skipsMonths(d.day) : s.leapOnly}</p>}
            {!kept && editing && !once && d.count !== "" && <p class="muted small">{s.countRestarts}</p>}
            {/* Only a person can ask to stop: a group's messages have no removal link. */}
            {kind === "contact" && (
                <label class="check">
                    <input type="checkbox" name="removal_link" checked={removalLink} onChange={(e: Event) => setRemovalLink((e.target as HTMLInputElement).checked)} />
                    <span>{s.removalLink}</span>
                </label>
            )}
            {kind === "contact" && removalLink && <p class="muted small">{s.removalLinkNote}</p>}
            <div class="f-foot">
                {/* An unchanged timing has no new first message to announce. */}
                {kept ? <span class="sched-preview" /> : <Preview built={built} />}
                {onClose && <button type="button" class="secondary" onClick={onClose}>{t.common.cancel}</button>}
                <button type="submit" disabled={"error" in built || !target}>{editing ? t.common.save : t.common.add}</button>
            </div>
        </form>
    )
}

/** A card's place while it is edited. Errors show next to the form; the outcome goes to the tab's status line. */
function EditCard({ s, note, onClose }: { s: Schedule; note: Note; onClose: () => void }) {
    const [status, here] = useStatus()
    return (
        <article class="tpl sched-card editing">
            <ScheduleForm editing={s} note={(text, done) => (done ? note(text, done) : here(text))} onClose={onClose} />
            <Status text={status} />
        </article>
    )
}

/** One schedule: the message as it will be sent, when it repeats and goes out next, and what can be done with it. */
function Card({ s, note }: { s: Schedule; note: Note }) {
    const t = tr()
    const readOnly = useReadOnly()
    const zone = stores.me.use().data?.timezone ?? "UTC"
    const [editing, setEditing] = useState(false)
    const done = s.completed && <span class="badge done"><Icon icon={Check} size={14} />{t.dash.scheduling.done}</span>
    const toggle = async () => {
        try {
            await unwrap(await routes(s).setActive(!s.active))
            note(s.active ? t.common.paused : t.common.resumed, true)
        } catch (err) {
            note(explain(err))
        }
    }
    const remove = async () => {
        if (!(await ask())) return
        try {
            await unwrap(await routes(s).remove())
            note(t.common.deleted, true)
        } catch (err) {
            note(explain(err))
        }
    }
    if (editing && !readOnly && !s.completed) return <EditCard s={s} note={note} onClose={() => setEditing(false)} />
    const next = s.active && s.next_run ? new Date(s.next_run) : null
    const when = next && new Intl.DateTimeFormat(t.locale, { dateStyle: "medium", timeStyle: "short", timeZone: zone }).format(next)
    // The bubble's time: of the next send, else of the start (already the user's wall clock).
    const time = new Intl.DateTimeFormat(t.locale, { timeStyle: "short", timeZone: next ? zone : "UTC" }).format(next ?? new Date(`${s.dtstart}Z`))
    return (
        <article class={`tpl sched-card freq-${freqOf(s.rrule)}${s.completed ? " done" : s.active ? "" : " paused"}`}>
            <div class="tpl-head">
                <Destination s={s} />
                <span class="muted small">{when ? `${when} · ` : ""}{s.device_name}</span>
            </div>
            <div class="wa-chat">
                <WaBubble body={s.message} image_url={s.image_url} time={time} />
            </div>
            <div class="tpl-foot">
                <strong class="title">{s.title}</strong>
                <span class="muted small">{s.template_name}</span>
                <span class="small sched-timing">{t.dash.scheduling.describe(s.rrule, s.dtstart, s.description)}</span>
                {!s.completed && s.kind === "contact" && s.opted_out && <p class="pause-error small">{t.dash.scheduling.optedOut}</p>}
                {readOnly ? (
                    done || (!s.active && <span class="badge paused">{t.common.paused}</span>)
                ) : (
                    <div class="actions">
                        {done}
                        {canToggle(s, zone, new Date()) && <button type="button" onClick={toggle}>{s.active ? t.common.pause : t.common.resume}</button>}
                        {!s.completed && (
                            <EditButton onClick={() => setEditing(true)} />
                        )}
                        <TrashButton onClick={remove} />
                    </div>
                )}
            </div>
        </article>
    )
}

export function Scheduling() {
    const t = tr()
    const schedules = stores.schedules.use().data ?? []
    const [status, note] = useStatus()
    const readOnly = useReadOnly()
    const { shown, more } = useBatches(schedules.length)
    return (
        <>
            {!readOnly && (
                <div class="group">
                    <h2>{t.dash.scheduling.newTitle}</h2>
                    <ScheduleForm note={note} />
                    <Status text={status} />
                </div>
            )}
            <div class="group">
                <div class="legend small muted" aria-label={t.dash.scheduling.legend}>
                    {FREQ_ORDER.map((v) => <span class={`chip freq-${v}`}>{t.dash.scheduling.repeats[v]}</span>)}
                </div>
                {schedules.length === 0 && <p class="muted">{t.dash.scheduling.empty}</p>}
                <div class="tpl-grid next-grid sched-grid">
                    {inListOrder(schedules).slice(0, shown).map((s) => <Card key={s.key} s={s} note={note} />)}
                </div>
                {more}
            </div>
        </>
    )
}
