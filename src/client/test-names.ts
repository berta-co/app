// The name a template is test-sent with: the sample of the template's language until the user types their own, which
// this browser then remembers for that language.
import type { Lang } from "../i18n"
import { langs } from "../i18n/langs"

type Name = { first_name: string; last_name: string }

const key = (lang: Lang) => `berta-test-name-${lang}`

/** `storage` defaults to localStorage, which may throw just by being read. */
export function loadTestName(lang: Lang, storage?: Pick<Storage, "getItem">): Name {
    try {
        const saved = JSON.parse((storage ?? localStorage).getItem(key(lang)) ?? "null") as Partial<Name> | null
        if (typeof saved?.first_name === "string" && saved.first_name && typeof saved.last_name === "string") return { first_name: saved.first_name, last_name: saved.last_name }
    } catch {}
    return langs[lang].sampleName
}

export function saveTestName(lang: Lang, name: Name, storage?: Pick<Storage, "setItem">): void {
    try {
        ;(storage ?? localStorage).setItem(key(lang), JSON.stringify(name))
    } catch {}
}
