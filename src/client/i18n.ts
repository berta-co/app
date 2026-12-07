// The dashboard's language: set once from the embedded state (the page was served at /<lang>/dash), read by every component through `tr()`.
import type { Translation } from "../i18n"
import { langs } from "../i18n/langs"
import type { Lang } from "../i18n"

let current: Translation = langs.en
export const setLang = (lang: Lang): void => void (current = langs[lang])
export const tr = (): Translation => current

/** `/<other>/dash` for the language switcher, keeping the open tab (#hash). */
export const switchHref = (lang: Lang): string => `/${lang}/dash${location.hash}`
