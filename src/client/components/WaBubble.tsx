// The WhatsApp-style message preview shared by the Templates and Scheduling tabs (styles: .wa-* in style.css).
// dir="auto" lives here, so every preview picks its direction (Hebrew/Arabic RTL, Latin LTR) from its own text.
// Text is rendered as text nodes only, so user text is never parsed as HTML.
const PLACEHOLDER = /(\{\{(?:name|first_name|last_name)\}\})/g

/** `highlight` colours {{placeholders}} (templates); `ticks` adds the read ticks (templates); `footer` shows the "berta.co" that is added when sending (src/footer.ts). */
export function WaBubble({ body, image_url = null, time, ticks = false, highlight = false, footer = false }: { body: string; image_url?: string | null; time: string; ticks?: boolean; highlight?: boolean; footer?: boolean }) {
    return (
        <div class="wa-bubble" dir="auto">
            {image_url && <img class="wa-img" src={image_url} alt="" loading="lazy" />}
            <div class="wa-text">{highlight ? body.split(PLACEHOLDER).map((part, i) => (i % 2 ? <span class="ph">{part}</span> : part)) : body}{footer && <span class="wa-footer">{"\n\nberta.co"}</span>}</div>
            <span class="wa-meta">
                <span>{time}</span>
                {ticks && (
                    <span class="wa-ticks">
                        <svg viewBox="0 0 16 11" width="16" height="11" aria-hidden="true">
                            <path fill="#53bdeb" d="M11.07.65 4.9 7.97 2.5 5.6a.6.6 0 0 0-.85.85l2.85 2.8a.6.6 0 0 0 .88-.04L11.98 1.5a.6.6 0 0 0-.91-.85Zm3.86 0-6.2 7.35-.3-.3-.6.72.45.45a.6.6 0 0 0 .88-.04l6.6-7.8a.6.6 0 0 0-.83-.38Z" />
                        </svg>
                    </span>
                )}
            </span>
        </div>
    )
}

export const clock = (): string => new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false })
