import { langs } from "./i18n/langs"
import type { Lang } from "./i18n"

/** A code, command or URL in a visible box with a copy button (public/copy.js). A block element: not inside a <p>. */
export const Snippet = ({ text, lang }: { text: string; lang: Lang }) => (
    <div class="snippet">
        <code>{text}</code>
        <button type="button" aria-live="polite" data-done={langs[lang].common.copied} data-failed={langs[lang].common.copyFailed}>{langs[lang].common.copy}</button>
    </div>
)
