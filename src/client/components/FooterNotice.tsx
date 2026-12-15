import { tr } from "../i18n"
import { stores } from "../stores"

/** Shown on every tab, with no way to dismiss it, while sent messages end with "berta.co" (until the first purchase). */
export function FooterNotice() {
    const t = tr().dash.footerNotice
    if (!stores.credits.use().data?.footer) return null
    return (
        <div class="footer-notice" role="status">
            <span>{t.text}</span>
            {<a href="#usage">{t.buy}</a>}
        </div>
    )
}
