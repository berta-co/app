// A walkthrough script in one language. The script (walkthrough/scripts/<id>.yml) is written in English and describes the
// steps once; walkthrough/i18n/<lang>.yml holds the words of another language: each script's title and captions (by step
// id), the sample text typed into the dashboard and, optionally, the sample phone number. Used by walkthrough/run.ts.
import type { Lang } from "../src/i18n"
import type { Action, Script, Target } from "./run"

/** The phone number the scripts are written with. */
const PHONE = "972501234567"

export type Strings = {
    /** English sample text → the language's. The same word for every script. */
    text: Record<string, string>
    /** The sample phone number (digits only) in place of the scripts' PHONE: one that fits the language's market. */
    phone?: string
    /** The time zone the browser reports (the dashboard shows it), for a market elsewhere than the machine's. */
    timezone?: string
    scripts: Record<string, { title: string; captions: Record<string, string> }>
}

/** The script with the language's words, `{lang}` in URLs filled in. Throws on a missing (or unused) translation. */
export function localize(script: Script, lang: Lang, strings?: Strings): Script {
    const out = structuredClone(script)
    out.lang = lang
    for (const s of out.steps) if (s.url) s.url = s.url.replaceAll("{lang}", lang)
    if (lang === "en") return out

    const words = strings?.scripts[script.id]
    if (!words) throw new Error(`${lang}: no words for the script "${script.id}"`)
    const fail = (problem: string): never => {
        throw new Error(`${lang}, ${script.id}: ${problem}`)
    }
    const ids = new Set(script.steps.map((s) => s.id))
    for (const id of Object.keys(words.captions)) if (!ids.has(id)) fail(`a caption for the unknown step "${id}"`)
    // Text without letters (a phone number) is the same everywhere.
    const say = (text: string) => (/\p{L}/u.test(text) ? (strings!.text[text] ?? fail(`no text for "${text}"`)) : text)
    const typed = (a: Action) => {
        if (a.action === "type" && a.value !== undefined) a.value = say(a.value)
    }
    out.title = words.title
    for (const s of out.steps) {
        s.caption = words.captions[s.id] ?? fail(`no caption for step "${s.id}"`)
        // A hand-taken screenshot has its text in the picture: what is typed over it stays.
        if (s.screenshot) continue
        for (const t of (s.targets ?? []) as (string | Target)[]) if (typeof t !== "string" && t.type !== undefined) t.type = say(t.type)
        for (const a of s.before ?? []) typed(a)
        if (s.action === "type" && s.value !== undefined) s.value = say(s.value)
    }
    // The number is typed, given to the paired device and waited for in selectors, so it is replaced wherever it stands.
    return strings!.phone ? (JSON.parse(JSON.stringify(out).replaceAll(PHONE, strings!.phone)) as Script) : out
}

/** Where a script's slideshow is written: English in the script's folder, another language in `<lang>/` beside it; the phone's recording under `mobile/`. */
export function outFolder({ id, out }: Pick<Script, "id" | "out">, lang: Lang, mobile = false): string {
    const english = mobile ? `public/walkthrough/mobile/${id}` : (out ?? `public/walkthrough/${id}`)
    if (lang === "en") return english
    const at = english.lastIndexOf("/")
    return `${english.slice(0, at)}/${lang}${english.slice(at)}`
}
