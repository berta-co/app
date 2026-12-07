import { useEffect, useRef, useState } from "hono/jsx/dom"
import { ApiError, api, unwrap } from "../api"
import { stores, type Boot } from "../stores"
import { useReadOnly } from "../read-only"
import { tr } from "../i18n"
import { ask } from "./Confirm"
import { GoogleIcon } from "./Icon"
import { TrashButton } from "./TrashButton"
import { Status, useStatus } from "./Status"
import type { Note } from "../status"
import { CONTACT_NAME_MAX } from "../../limits"

type Contact = Boot["contacts"][number]
type Draft = { first_name: string; last_name: string; phone: string; gender: string }

const explain = (e: unknown) => {
    const t = tr()
    const errors: Record<string, string> = { duplicate_phone: t.dash.contacts.duplicate, limit: t.dash.contacts.limit, invalid: t.dash.contacts.invalid }
    return e instanceof ApiError ? (errors[e.code] ?? t.common.somethingWrong) : t.common.somethingWrong
}
const payload = (d: Draft) => ({ first_name: d.first_name, last_name: d.last_name, phone: d.phone, gender: d.gender === "" ? null : (Number(d.gender) as 1 | 2) })
const draftOf = (c: Contact): Draft => ({ first_name: c.first_name, last_name: c.last_name, phone: `+${c.phone}`, gender: String(c.gender ?? "") })

function GenderSelect({ value, label, onInput, onChange }: { value: string; label: string; onInput?: (v: string) => void; onChange?: (v: string) => void }) {
    const t = tr().dash.contacts
    const GENDERS: [string, string][] = [["", "—"], ["1", t.male], ["2", t.female]]
    return (
        <select aria-label={label} onInput={(e) => onInput?.((e.target as HTMLSelectElement).value)} onChange={(e) => onChange?.((e.target as HTMLSelectElement).value)}>
            {GENDERS.map(([v, text]) => <option value={v} selected={v === value}>{text}</option>)}
        </select>
    )
}

function Row({ c, note }: { c: Contact; note: Note }) {
    const t = tr()
    // `draft` holds what the user is typing; while it is set, store refreshes do not overwrite the row.
    const [draft, setDraft] = useState<Draft | null>(null)
    const shown = draft ?? draftOf(c)
    const readOnly = useReadOnly()
    const edit = (patch: Partial<Draft>) => setDraft({ ...shown, ...patch })
    const cancelled = useRef(false) // Escape: the blur it causes must not save
    const save = async (next: Draft) => {
        const saved = draftOf(c)
        if (!next.first_name.trim() || !next.phone.trim() || JSON.stringify(next) === JSON.stringify(saved)) return setDraft(null)
        note(t.common.saving)
        try {
            await unwrap(await api.contact[":id"].$put({ param: { id: String(c.contact_id) }, json: payload(next) }))
            note(t.common.saved, true)
            // Typing that continued during the save stays, and is saved when its field is left.
            setDraft((now) => (now && JSON.stringify(now) !== JSON.stringify(next) ? now : null))
        } catch (err) {
            note(explain(err))
            setDraft(null)
        }
    }
    // Saved on leaving a field. Not `onChange`: hono/jsx/dom listens to `input` for it, as React does.
    const leave = () => {
        if (cancelled.current) return void (cancelled.current = false)
        if (draft) void save(draft)
    }
    const keys = (e: KeyboardEvent) => {
        if (e.key === "Escape") {
            cancelled.current = true
            setDraft(null)
            ;(e.target as HTMLElement).blur()
        } else if (e.key === "Enter") (e.target as HTMLElement).blur()
    }
    const remove = async () => {
        if (!(await ask(t.dash.contacts.deleteConfirm(c.name)))) return
        try {
            await unwrap(await api.contact[":id"].$delete({ param: { id: String(c.contact_id) } }))
            note(t.common.deleted, true)
        } catch (err) {
            note(explain(err))
        }
    }
    if (readOnly)
        return (
            <li class="contact read">
                <strong>{c.name}</strong>
                <span class="phone" dir="ltr">+{c.phone}</span>
            </li>
        )
    return (
        <li class="contact">
            <input value={shown.first_name} maxlength={CONTACT_NAME_MAX} required aria-label={t.dash.contacts.firstName} onInput={(e) => edit({ first_name: (e.target as HTMLInputElement).value })} onBlur={leave} onKeyDown={keys} />
            <input value={shown.last_name} maxlength={CONTACT_NAME_MAX} aria-label={t.dash.contacts.lastName} onInput={(e) => edit({ last_name: (e.target as HTMLInputElement).value })} onBlur={leave} onKeyDown={keys} />
            <input class="phone" dir="ltr" value={shown.phone} required aria-label={t.dash.contacts.phone} onInput={(e) => edit({ phone: (e.target as HTMLInputElement).value })} onBlur={leave} onKeyDown={keys} />
            <GenderSelect value={shown.gender} label={t.dash.contacts.gender} onChange={(v) => save({ ...shown, gender: v })} />
            <div class="actions">
                <TrashButton onClick={remove} />
            </div>
        </li>
    )
}

type Imported = { type: "contacts-imported"; status: "ok" | "toomany" | "denied" | "failed"; created: number; skipped: number; found: number; room: number }

/** The text for a finished Google import (announced by the tab that ran it, see public/login.js). */
const importedText = (r: Imported) => {
    const t = tr().dash.contacts
    if (r.status === "toomany") return t.googleTooMany(r.found, r.room)
    if (r.status !== "ok") return r.status === "denied" ? t.googleDenied : t.googleFailed
    return t.googleImported(r.created, r.skipped)
}

export function Contacts() {
    const t = tr()
    const contacts = stores.contacts.use().data ?? []
    const [status, note] = useStatus()
    const [gender, setGender] = useState("")
    const readOnly = useReadOnly()
    useEffect(() => {
        if (!("BroadcastChannel" in window)) return
        const channel = new BroadcastChannel("berta-auth")
        channel.onmessage = (e) => {
            if (e.data?.type !== "contacts-imported") return
            stores.contacts.refetch()
            const r = e.data as Imported
            note(importedText(r), r.status === "ok")
        }
        return () => channel.close()
    }, [])
    // Opens the Google consent in a new tab (the dashboard keeps its place); a blocked popup falls back to the plain link.
    const importGoogle = (e: Event) => {
        if (window.open("/login?contacts=1", "berta-import")) e.preventDefault()
    }
    const add = async (e: Event) => {
        e.preventDefault()
        const form = e.currentTarget as HTMLFormElement
        const f = form.elements as unknown as Record<string, HTMLInputElement>
        note(t.common.adding)
        try {
            await unwrap(await api.contact.$post({ json: payload({ first_name: f.first_name!.value, last_name: f.last_name!.value, phone: f.phone!.value, gender }) }))
            form.reset()
            setGender("")
            note(t.common.added, true)
        } catch (err) {
            note(explain(err))
        }
    }
    return (
        <>
            {!readOnly && (
                <>
                    <div class="group">
                        <p><a class="button google" href="/login?contacts=1" onClick={importGoogle} title={t.dash.contacts.importGoogleTitle}><GoogleIcon />{t.dash.contacts.importGoogle}</a></p>
                    </div>
                    <div class="group">
                        <h2>{t.dash.contacts.newTitle}</h2>
                        <form class="inline add wide" onSubmit={add}>
                            <input name="first_name" placeholder={t.dash.contacts.firstName} maxlength={CONTACT_NAME_MAX} required aria-label={t.dash.contacts.firstName} />
                            <input name="last_name" placeholder={t.dash.contacts.lastName} maxlength={CONTACT_NAME_MAX} aria-label={t.dash.contacts.lastName} />
                            <input name="phone" placeholder={t.dash.contacts.phonePlaceholder} required aria-label={t.dash.contacts.phone} dir="ltr" />
                            <GenderSelect value={gender} label={t.dash.contacts.gender} onInput={setGender} />
                            <button type="submit">{t.common.add}</button>
                        </form>
                        <Status text={status} />
                    </div>
                </>
            )}
            <div class="group">
                {contacts.length === 0 && <p class="muted">{t.dash.contacts.empty}</p>}
                <ul class="devices contacts">
                    {contacts.map((c) => <Row key={c.contact_id} c={c} note={note} />)}
                </ul>
            </div>
        </>
    )
}
