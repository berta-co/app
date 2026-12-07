import { useReadOnly } from "../read-only"
import { tr } from "../i18n"
import { stores } from "../stores"
import { isSetUp } from "../derived"

/** Shown on every tab, with no way to dismiss it, while sent messages end with "berta.co" (until the first purchase). */
export function FooterNotice() {
    const t = tr().dash.footerNotice
    const readOnly = useReadOnly()
    const setUp = isSetUp(stores.devices.use().data ?? [])
    if (!stores.credits.use().data?.footer) return null
    return (
        <div class="footer-notice" role="status">
            <span>{t.text}</span>
            {!readOnly && setUp && <a href="#usage">{t.buy}</a>}
        </div>
    )
}
