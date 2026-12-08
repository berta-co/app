// The available languages and how to pick one: the URL says it (/<lang>/...); when it does not, the `lang` cookie, then Accept-Language.
import { en } from "./en"
import { es } from "./es"
import { he } from "./he"
import { pt } from "./pt"
import type { Lang, Translation } from "./index"

export const langs: Record<Lang, Translation> = { en, he, es, pt }
export const LANGS = Object.keys(langs) as Lang[]
export const DEFAULT_LANG: Lang = "en"
export const LANG_COOKIE = "lang"

export const isLang = (v: unknown): v is Lang => typeof v === "string" && Object.hasOwn(langs, v)

/** The best language for a request that did not name one (cookie first, then Accept-Language such as "he-IL,he;q=0.9,en;q=0.8"). */
export function pickLang(cookie: string | undefined, acceptLanguage: string | undefined): Lang {
    if (isLang(cookie)) return cookie
    for (const part of (acceptLanguage ?? "").split(",")) {
        const tag = part.split(";")[0]!.trim().toLowerCase().split("-")[0]
        if (isLang(tag)) return tag
    }
    return DEFAULT_LANG
}

/** `/he/dash` → { lang: "he", rest: "/dash" }; a path without a language gives lang null. */
export function splitLangPath(path: string): { lang: Lang | null; rest: string } {
    const m = /^\/([a-z]{2})(\/.*)?$/.exec(path)
    if (m && isLang(m[1])) return { lang: m[1], rest: m[2] ?? "/" }
    return { lang: null, rest: path }
}
