import { useRef, useState } from "hono/jsx/dom"
import { ApiError, api, unwrap } from "../api"
import { imageError } from "../image-error"
import { fitImage, IMAGE_TYPES } from "../fit-image"
import { stores, type Boot } from "../stores"
import { useReadOnly } from "../read-only"
import { tr } from "../i18n"
import { LANGS, langs } from "../../i18n/langs"
import type { Lang } from "../../i18n"
import { ask } from "./Confirm"
import { WaBubble, clock } from "./WaBubble"
import { EditButton } from "./EditButton"
import { TrashButton } from "./TrashButton"
import { Status, useStatus } from "./Status"
import { TemplateTest } from "./TemplateTest"
import type { Note } from "../status"
import { hasUnknownPlaceholder, maxRenderedLength } from "../../template"
import { CONTACT_NAME_MAX, MESSAGE_MAX, TEMPLATE_NAME_MAX } from "../../limits"

type Template = Boot["templates"][number]

const explain = (e: unknown) => {
    const t = tr()
    const errors: Record<string, string> = { limit: t.dash.templates.limit, invalid: t.dash.templates.invalid }
    return e instanceof ApiError ? (errors[e.code] ?? t.common.somethingWrong) : t.common.somethingWrong
}
const toBase64 = async (file: Blob) => {
    const bytes = new Uint8Array(await file.arrayBuffer())
    let bin = ""
    for (let i = 0; i < bytes.length; i += 8192) bin += String.fromCharCode(...bytes.subarray(i, i + 8192))
    return btoa(bin)
}

/** The language the message is written in (it picks the language of what is added to it, such as the removal link's line). */
function LangSelect({ value, onChange }: { value: Lang; onChange?: (lang: Lang) => void }) {
    return (
        <label class="tpl-lang">
            <span>{tr().dash.templates.language}</span>
            <select name="lang" value={value} onChange={(e: Event) => onChange?.((e.target as HTMLSelectElement).value as Lang)}>
                {LANGS.map((l) => <option key={l} value={l} lang={l}>{langs[l].name}</option>)}
            </select>
        </label>
    )
}

/** How much of MESSAGE_MAX the body takes with the longest names filled in (what the server checks on save). */
function Counter({ body }: { body: string }) {
    const used = maxRenderedLength(body.trim())
    return <span class={used > MESSAGE_MAX ? "counter over" : "counter"} title={tr().dash.templates.counterNote(CONTACT_NAME_MAX)}><bdi dir="ltr">{used} / {MESSAGE_MAX}</bdi></span>
}

function Card({ t: tpl, note }: { t: Template; note: Note }) {
    const t = tr()
    const [draft, setDraft] = useState<{ name: string; body: string; lang: Lang } | null>(null) // set while editing
    const [uploading, setUploading] = useState(false)
    const pick = useRef<HTMLInputElement>(null)
    const readOnly = useReadOnly()
    const [testing, setTesting] = useState(false)
    // Why a picture was refused is said on its card: the tab's own status line may be far off screen.
    const [imageStatus, imageNote] = useStatus()
    const paired = (stores.devices.use().data ?? []).some((d) => d.paired)
    const id = { param: { id: String(tpl.template_id) } }

    const upload = async () => {
        const file = pick.current?.files?.[0]
        if (!file) return
        imageNote("")
        note(t.dash.templates.uploading)
        setUploading(true)
        try {
            await unwrap(await api.template[":id"].image.$put({ ...id, json: { image_base64: await toBase64(await fitImage(file)) } }))
            note(t.dash.templates.imageSaved, true)
        } catch (err) {
            note("")
            imageNote(imageError(err, t.dash.templates.imageErrors))
        }
        setUploading(false)
        if (pick.current) pick.current.value = ""
    }
    const removeImage = async () => {
        try {
            await unwrap(await api.template[":id"].image.$delete(id))
            note(t.dash.templates.imageRemoved, true)
        } catch (err) {
            note(explain(err))
        }
    }
    const remove = async () => {
        if (!(await ask(t.dash.templates.deleteConfirm(tpl.name)))) return
        try {
            await unwrap(await api.template[":id"].$delete(id))
            note(t.common.deleted, true)
        } catch (err) {
            note(explain(err))
        }
    }
    const save = async (e: Event) => {
        e.preventDefault()
        if (!draft) return
        if (hasUnknownPlaceholder(draft.body)) return note(t.dash.templates.unknownPlaceholder)
        try {
            await unwrap(await api.template[":id"].$put({ ...id, json: draft }))
            setDraft(null)
            note(t.common.saved, true)
        } catch (err) {
            note(explain(err))
        }
    }

    if (readOnly)
        return (
            <article class="tpl">
                <div class="tpl-head">
                    <strong>{tpl.name}</strong>
                </div>
                <div class="wa-chat">
                    <WaBubble body={tpl.body} image_url={tpl.image_url} time={clock()} ticks highlight />
                </div>
            </article>
        )
    if (draft)
        return (
            <article class="tpl">
                <form class="tpl-form" onSubmit={save}>
                    <input value={draft.name} maxlength={TEMPLATE_NAME_MAX} required aria-label={t.dash.templates.label} autofocus onInput={(e) => setDraft({ ...draft, name: (e.target as HTMLInputElement).value })} />
                    <textarea dir="auto" value={draft.body} maxlength={MESSAGE_MAX} rows={5} required aria-label={t.dash.templates.message} onInput={(e) => setDraft({ ...draft, body: (e.target as HTMLTextAreaElement).value })}></textarea>
                    <Counter body={draft.body} />
                    <LangSelect value={draft.lang} onChange={(lang) => setDraft({ ...draft, lang })} />
                    <div class="actions">
                        <button type="button" class="secondary" onClick={() => setDraft(null)}>{t.common.cancel}</button>
                        <button type="submit">{t.common.save}</button>
                    </div>
                </form>
            </article>
        )
    return (
        <article class="tpl">
            <div class="tpl-head">
                <strong>{tpl.name}</strong>
                <div class="actions">
                    <button type="button" class="secondary" disabled={uploading} aria-busy={uploading ? "true" : undefined} onClick={() => pick.current?.click()}>
                        {uploading ? t.dash.templates.uploading : tpl.image_url ? t.dash.templates.replaceImage : t.dash.templates.addImage}
                    </button>
                    {tpl.image_url && <button type="button" class="danger" disabled={uploading} onClick={removeImage}>{t.dash.templates.removeImage}</button>}
                </div>
            </div>
            <div class="wa-chat">
                <WaBubble body={tpl.body} image_url={tpl.image_url} time={clock()} ticks highlight />
            </div>
            <Status text={imageStatus} error />
            <div class="tpl-foot">
                <div class="actions">
                    {paired && <button type="button" onClick={() => setTesting(true)}>{t.dash.templates.sendTest}</button>}
                    <EditButton onClick={() => setDraft({ name: tpl.name, body: tpl.body, lang: tpl.lang })} />
                    <TrashButton onClick={remove} />
                </div>
            </div>
            <input type="file" accept={IMAGE_TYPES.join(",")} hidden ref={pick} onChange={upload} />
            {testing && <TemplateTest t={tpl} onClose={() => setTesting(false)} />}
        </article>
    )
}

export function Templates() {
    const t = tr()
    const templates = stores.templates.use().data ?? []
    const [status, note] = useStatus()
    const [body, setBody] = useState("") // of the new template, for its counter
    const readOnly = useReadOnly()
    const add = async (e: Event) => {
        e.preventDefault()
        const form = e.currentTarget as HTMLFormElement
        const f = form.elements as unknown as Record<string, HTMLInputElement>
        if (hasUnknownPlaceholder(f.body!.value)) return note(t.dash.templates.unknownPlaceholder)
        note(t.common.adding)
        try {
            await unwrap(await api.template.$post({ json: { name: f.name!.value, body: f.body!.value, lang: f.lang!.value as Lang } }))
            form.reset()
            f.lang!.value = t.lang // reset() goes back to the first option, not to the user's language
            setBody("")
            note(t.common.added, true)
        } catch (err) {
            note(explain(err))
        }
    }
    return (
        <>
            {!readOnly && (
                <div class="group">
                    <h2>{t.dash.templates.newTitle}</h2>
                    <div class="tpl-new">
                        <form class="tpl-form" onSubmit={add}>
                            <input name="name" placeholder={t.dash.templates.labelPlaceholder} maxlength={TEMPLATE_NAME_MAX} required aria-label={t.dash.templates.label} />
                            <textarea name="body" dir="auto" placeholder={t.dash.templates.bodyPlaceholder} maxlength={MESSAGE_MAX} rows={4} required aria-label={t.dash.templates.message} onInput={(e) => setBody((e.target as HTMLTextAreaElement).value)}></textarea>
                            <Counter body={body} />
                            <LangSelect value={t.lang} />
                            <div><button type="submit">{t.common.add}</button></div>
                        </form>
                        <aside class="cheat" aria-label={t.dash.templates.placeholders}>
                            <h3>{t.dash.templates.placeholders}</h3>
                            <dl>
                                <dt><code>{"{{first_name}}"}</code></dt>
                                <dd>{t.dash.templates.firstName}</dd>
                                <dt><code>{"{{full_name}}"}</code></dt>
                                <dd>{t.dash.templates.fullName}</dd>
                            </dl>
                            <p class="muted small">{t.dash.templates.placeholdersNote}</p>
                        </aside>
                    </div>
                    <Status text={status} />
                </div>
            )}
            <div class="group">
                {templates.length === 0 && <p class="muted">{t.dash.templates.empty}</p>}
                <div class="tpl-grid">
                    {templates.map((x) => <Card key={x.template_id} t={x} note={note} />)}
                </div>
            </div>
        </>
    )
}
