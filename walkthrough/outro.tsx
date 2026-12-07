// bun walkthrough/outro.tsx out.mp4 [--feed] [--lang he] [--at 1,4]
// The closing card of every video: the logo, berta.co and the tag line come in, then the logo's clock runs an hour. 1920x1080, or
// 1080x1350 with --feed. Silent: a video's music runs over it. --at saves PNG stills of those seconds (out is then the folder).
import type { Lang } from "../src/i18n"
import { DEFAULT_LANG, isLang, langs } from "../src/i18n/langs"
import { BubbleTail } from "../src/animations/mocks"
import { onPage, record, stills } from "./animation-video"
import { FORMATS } from "./video"

/** Seconds, the final hold included. */
export const OUTRO_SECONDS = 5

// The text of a <style> is escaped: no quotes and no `>` in here.
const CSS = `
body { margin: 0; overflow: hidden; }
.outro { position: relative; width: 100vw; height: 100vh; display: flex; flex-direction: column; align-items: center; justify-content: center; background: #efeae2; color: #0d0d0d; font-family: ui-sans-serif, Inter, system-ui, -apple-system, Segoe UI, sans-serif; }
.outro .doodle { position: absolute; inset: 0; background: url(/doodle.svg) 0 0 / 700px auto repeat; opacity: .07; mix-blend-mode: multiply; }
.outro svg, .outro p { position: relative; }
.outro .logo { width: 38vmin; height: 38vmin; animation: logo .6s both cubic-bezier(.3, 1.5, .5, 1); }
.outro line.hour, .outro line.minute { transform-origin: 52px 48px; animation: minute 1.4s 2.2s both cubic-bezier(.65, 0, .35, 1); }
.outro line.hour { animation-name: hour; }
.name { display: flex; margin: 3vmin 0 0; padding-bottom: .08em; overflow: hidden; font-size: 14vmin; font-weight: 800; letter-spacing: -.02em; line-height: 1.15; }
.name span { animation: letter .5s calc(.55s + var(--i) * 55ms) both cubic-bezier(.2, 1.4, .4, 1); }
@keyframes logo { from { transform: scale(.3); opacity: 0; } }
@keyframes minute { from { transform: rotate(-360deg); } }
@keyframes hour { from { transform: rotate(-30deg); } }
@keyframes letter { from { transform: translateY(110%); } }
.tagline { position: relative; display: flex; flex-direction: column; margin: 3vmin 0 0; padding-block: .35em .25em; padding-inline: .7em .6em; background: #d9fdd3; border-radius: .45em; border-start-end-radius: 0; filter: drop-shadow(0 .06em .08em rgb(0 0 0 / .2)); font-size: min(5.2vmin, calc(150vmin / var(--chars))); transform-origin: top right; animation: tagline .55s 1.5s both cubic-bezier(.3, 1.6, .5, 1); }
.outro .tagline p { margin: 0; white-space: nowrap; line-height: 1.35; }
.outro .tagline .tail { position: absolute; top: 0; inset-inline-start: calc(100% - 1px); width: .8em; height: 1.3em; animation: none; }
.meta { display: flex; align-items: center; justify-content: flex-end; gap: .25em; font-size: .6em; color: #667781; }
.outro .tagline .meta svg { width: 1.45em; height: 1em; animation: none; }
[dir=rtl] .tagline { transform-origin: top left; }
[dir=rtl] .tagline .tail { transform: scaleX(-1); }
[dir=rtl] .meta { justify-content: flex-start; }
@keyframes tagline { from { transform: translateY(1em) scale(.4); opacity: 0; } }
`

/** The drawing of logo.svg, its hands turning as a clock's do: an hour passes, ending on the logo's time. */
const Logo = () => (
    <svg class="logo" viewBox="0 0 100 100" aria-hidden="true">
        <circle cx="52" cy="48" r="42" fill="#25D366" />
        <polygon points="12.5,62.4 37.6,87.5 8,92" fill="#25D366" />
        <circle cx="52" cy="48" r="28" fill="none" stroke="#fff" stroke-width="5" />
        <g stroke="#fff" stroke-width="2.6" stroke-linecap="round">
            <line x1="52" y1="26.5" x2="52" y2="30" />
            <line x1="52" y1="66" x2="52" y2="69.5" />
            <line x1="30.5" y1="48" x2="34" y2="48" />
            <line x1="70" y1="48" x2="73.5" y2="48" />
        </g>
        <g stroke="#fff" stroke-width="4" stroke-linecap="round">
            <line class="minute" x1="52" y1="48" x2="48.38" y2="34.48" />
            <line class="hour" x1="52" y1="48" x2="62" y2="54" />
        </g>
        <circle cx="52" cy="48" r="3" fill="#fff" />
    </svg>
)

/** The tag line as a message sent in WhatsApp: the tail, the time and the read ticks. One line: a longer language gets
 * smaller type. */
const Message = ({ text }: { text: string }) => (
    <div class="tagline" style={`--chars:${text.length}`}>
        <BubbleTail />
        <p>{text}</p>
        <span class="meta" dir="ltr">
            9:00
            <svg viewBox="0 0 16 11" aria-hidden="true">
                <path fill="#53bdeb" d="M11.07.65 4.9 7.97 2.5 5.6a.6.6 0 0 0-.85.85l2.85 2.8a.6.6 0 0 0 .88-.04L11.98 1.5a.6.6 0 0 0-.91-.85Zm3.86 0-6.2 7.35-.3-.3-.6.72.45.45a.6.6 0 0 0 .88-.04l6.6-7.8a.6.6 0 0 0-.83-.38Z" />
            </svg>
        </span>
    </div>
)

export function outroPage(lang: Lang) {
    return String(
        <html lang={lang} dir={langs[lang].dir}>
            <head>
                <meta charset="utf-8" />
                <style>{CSS}</style>
            </head>
            <body>
                <div class="outro">
                    <div class="doodle"></div>
                    <Logo />
                    <p class="name" dir="ltr">
                        {[..."berta.co"].map((c, i) => (
                            <span style={`--i:${i}`}>{c}</span>
                        ))}
                    </p>
                    <Message text={langs[lang].animations.outro} />
                </div>
            </body>
        </html>,
    )
}

if (import.meta.main) {
    const args = process.argv.slice(2)
    const option = (name: string) => {
        const i = args.indexOf(name)
        return i < 0 ? undefined : args.splice(i, 2)[1]
    }
    const lang = option("--lang") ?? DEFAULT_LANG
    const at = option("--at")?.split(",").map(Number)
    const [out] = args.filter((a) => a !== "--feed")
    if (!out || !isLang(lang)) throw new Error("usage: bun walkthrough/outro.tsx <out.mp4> [--feed] [--lang he] [--at 1,4]")
    await onPage(outroPage(lang), args.includes("--feed") ? FORMATS.feed : FORMATS.wide, async (page) => {
        if (at) return stills(page, out, at)
        await record(page, out, OUTRO_SECONDS)
        console.log(`outro (${lang}): ${OUTRO_SECONDS}s -> ${out}`)
    })
}
