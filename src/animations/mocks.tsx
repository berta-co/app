// Simplified drawings of Claude Code, a browser and a phone running WhatsApp: only the parts a step is about. Times are
// seconds from the start of the animation; public/animation.css does the moving. No screenshots, nothing from a user.
import { Check, EllipsisVertical, Laptop, Lock, MessageCircle, QrCode } from "lucide"
import type { Child } from "hono/jsx"
import { asset } from "../assets"
import { Icon } from "../icons"

const seconds = (n: number) => `${n.toFixed(3)}s`

/** Appears at `at`. */
export const At = ({ at, class: name = "", dir, children }: { at: number; class?: string; dir?: "ltr" | "rtl"; children?: Child }) => (
    <div class={`an-at ${name}`} dir={dir} style={`--t:${seconds(at)}`}>{children}</div>
)

/** Visible from `from` until `to` (without it: to the end), on top of its siblings. */
export const Layer = ({ from, to, class: name = "", children }: { from: number; to?: number; class?: string; children?: Child }) => (
    <div class={`an-layer ${to === undefined ? "an-stays" : ""} ${name}`} style={`--from:${seconds(from)}${to === undefined ? "" : `;--to:${seconds(to)}`}`}>{children}</div>
)

/** The tip of a sent WhatsApp message's bubble, at its top end. */
export const BubbleTail = () => (
    <svg class="tail" viewBox="0 0 8 13" aria-hidden="true">
        <path fill="#d9fdd3" d="M5.188 0H0v11.193l6.467-8.625C7.526 1.156 6.958 0 5.188 0z" />
    </svg>
)

/** A finger's touch on the element it is inside. */
export const Tap = ({ at }: { at: number }) => <span class="an-tap" style={`--t:${seconds(at)}`}></span>

const graphemes = (text: string) => [...new Intl.Segmenter().segment(text)].map((g) => g.segment)

/** How long typing `text` takes at `step` seconds a character. */
export const typingTime = (text: string, step: number) => graphemes(text).length * step

/** Numbers and Latin words: kept together left to right, or right-to-left text would order their separate letters backwards. */
const LTR_RUN = /([+0-9A-Za-z](?:[+0-9A-Za-z .:/_-]*[0-9A-Za-z])?)/

/** `text` typed from `at`, with a caret. The room is taken from the start, so nothing moves. */
export const Typed = ({ text, at, step = 0.035 }: { text: string; at: number; step?: number }) => {
    let i = 0
    const letters = (part: string) =>
        graphemes(part).map((c) => (
            <span class="an-ch" style={`--t:${seconds(at + i++ * step)};--step:${seconds(step)}`}>{c}</span>
        ))
    // split() puts the captured runs at the odd places.
    return <>{text.split(LTR_RUN).map((part, n) => (n % 2 ? <bdi dir="ltr">{letters(part)}</bdi> : letters(part)))}</>
}

/** Claude Code's mascot (claudecode.svg), with its eyes drawn apart so they can blink. */
export const ClaudeLogo = () => (
    <svg class="an-claude" viewBox="0 4 24 17" aria-hidden="true">
        <path fill="#D97757" d="M20.998 10.949H24v3.102h-3v3.028h-1.487V20H18v-2.921h-1.487V20H15v-2.921H9V20H7.488v-2.921H6V20H4.487v-2.921H3V14.05H0V10.95h3V5h17.998z" />
        <rect class="an-eye" x="6" y="8.102" width="1.488" height="2.847" />
        <rect class="an-eye" x="16.51" y="8.102" width="1.49" height="2.847" />
    </svg>
)

/** Claude Code in a terminal window; `shell`: the window before it is started. */
export const Terminal = ({ shell = false, children }: { shell?: boolean; children?: Child }) => (
    <div class="an-window an-terminal" dir="ltr">
        <div class="an-bar"><i></i><i></i><i></i></div>
        <div class="an-term">
            {!shell && (
                <div class="an-welcome">
                    <ClaudeLogo />
                    <div><b>Claude Code</b><span>Opus 6.7</span><span>~/family</span></div>
                </div>
            )}
            {children}
        </div>
    </div>
)

/** A shell command, typed. */
export const Command = ({ text, at, step }: { text: string; at: number; step?: number }) => (
    <At at={at - 0.4} class="an-command"><span class="an-sign">~/family $</span><span><Typed text={text} at={at} step={step} /></span></At>
)

/** What the user types to Claude, in its input box. */
export const Prompt = ({ text, at, step, dir }: { text: string; at: number; step?: number; dir?: "ltr" | "rtl" }) => (
    <At at={at - 0.2} class="an-prompt" dir={dir}><span class="an-sign">&gt;</span><span class="an-text" dir="auto"><Typed text={text} at={at} step={step} /></span></At>
)

export const Tool = ({ name, at }: { name: string; at: number }) => (
    <At at={at} class="an-tool"><i></i><span><b>berta</b> - {name} (MCP)</span></At>
)

export const Reply = ({ at, dir, children }: { at: number; dir?: "ltr" | "rtl"; children?: Child }) => (
    <At at={at} class="an-reply" dir={dir}><i></i><div class="an-text">{children}</div></At>
)

/** A line of Claude Code's own menus, chosen at `pick`. */
export const Option = ({ at, pick, children }: { at: number; pick: number; children?: Child }) => (
    <At at={at} class="an-option an-touch"><span class="an-chosen" style={`--t:${seconds(pick)}`}></span><span>{children}</span></At>
)

export const Browser = ({ url, children }: { url: string; children?: Child }) => (
    <div class="an-window an-browser">
        <div class="an-bar" dir="ltr"><i></i><i></i><i></i><span class="an-url"><Icon icon={Lock} size={14} />{url}</span></div>
        <div class="an-page">{children}</div>
    </div>
)

export const Brand = () => (
    <div class="an-brand" dir="ltr"><img src={asset("/logo.svg")} alt="" width="40" height="40" />berta.co</div>
)

/** A made-up QR code: it looks like one and says nothing. */
export const FakeQr = () => {
    const n = 25
    const finder = (x: number, y: number) => (x < 8 && y < 8) || (x >= n - 8 && y < 8) || (x < 8 && y >= n - 8)
    const cells: [number, number][] = []
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (!finder(x, y) && (x * 7 + y * 13 + x * y * 5 + ((x ^ y) % 3)) % 7 < 3) cells.push([x, y])
    return (
        <svg class="an-qr" viewBox={`-1 -1 ${n + 2} ${n + 2}`} shape-rendering="crispEdges" aria-hidden="true">
            <rect x="-1" y="-1" width={n + 2} height={n + 2} fill="#fff" />
            {cells.map(([x, y]) => <rect x={x} y={y} width="1" height="1" />)}
            {[[0, 0], [n - 7, 0], [0, n - 7]].map(([x, y]) => (
                <>
                    <rect x={x! + 0.5} y={y! + 0.5} width="6" height="6" fill="none" stroke="#000" />
                    <rect x={x! + 2} y={y! + 2} width="3" height="3" />
                </>
            ))}
        </svg>
    )
}

export const Phone = ({ children }: { children?: Child }) => (
    <div class="an-phone"><div class="an-screen">{children}</div></div>
)

const AppBar = ({ title, children }: { title: string; children?: Child }) => (
    <div class="an-appbar"><span>{title}</span>{children}</div>
)

/** The chat list with its menu button; the menu opens at `open` and "Linked devices" is tapped at `pick`. */
export const ChatList = ({ menu, linked, open, pick }: { menu: string; linked: string; open: number; pick: number }) => (
    <>
        <AppBar title="WhatsApp">
            <span class="an-touch" aria-label={menu}><Icon icon={EllipsisVertical} size={22} /><Tap at={open} /></span>
        </AppBar>
        {[1, 2, 3, 4, 5].map(() => <div class="an-chat"><i></i><div><b></b><b></b></div></div>)}
        <At at={open + 0.25} class="an-menu">
            <span></span>
            <span class="an-touch an-pick"><Icon icon={Laptop} size={18} />{linked}<Tap at={pick} /></span>
            <span></span>
        </At>
    </>
)

export const LinkedDevices = ({ title, button, tap }: { title: string; button: string; tap: number }) => (
    <>
        <AppBar title={title} />
        <div class="an-center">
            <Icon icon={Laptop} size={64} />
            <span class="an-wa-button an-touch">{button}<Tap at={tap} /></span>
        </div>
    </>
)

/** The camera finds the QR code; "link with phone number" sits below, tapped at `tap` if given. */
export const Scanner = ({ title, other, tap, found }: { title: string; other: string; tap?: number; found?: number }) => (
    <>
        <AppBar title={title} />
        <div class="an-camera">
            <div class="an-frame">
                {found !== undefined && <><div class="an-seen" style={`--t:${seconds(found - 1)}`}><FakeQr /></div><At at={found} class="an-found"><Icon icon={Check} size={72} /></At></>}
                {found === undefined && <Icon icon={QrCode} size={72} />}
                <b class="an-laser"></b>
            </div>
            <span class="an-other an-touch">{other}{tap !== undefined && <Tap at={tap} />}</span>
        </div>
    </>
)

export const CodeEntry = ({ title, code, at, step }: { title: string; code: string; at: number; step: number }) => {
    let typed = 0
    return (
        <>
            <AppBar title={title} />
            <div class="an-center">
                <Icon icon={MessageCircle} size={48} />
                <div class="an-code" dir="ltr">
                    {[...code].map((c) => (c === "-" ? <span>-</span> : <b><Typed text={c} at={at + typed++ * step} step={step} /></b>))}
                </div>
            </div>
        </>
    )
}

export const Linked = ({ title, done, at }: { title: string; done: string; at: number }) => (
    <>
        <AppBar title={title} />
        <div class="an-center">
            <At at={at} class="an-ok"><Icon icon={Check} size={72} /></At>
            <At at={at + 0.2}><b>{done}</b></At>
        </div>
    </>
)

/** Your chat with Mom: your message goes out at `at`, her answer arrives at `reply`. */
export const Chat = ({ name, today, message, answer, at, reply }: { name: string; today: string; message: string; answer: string; at: number; reply: number }) => (
    <>
        <AppBar title={name} />
        <div class="an-talk">
            <span class="an-day">{today}</span>
            <At at={at} class="an-msg an-out"><span dir="auto">{message}</span><span class="an-footer" dir="ltr">berta.co</span><time>9:00</time></At>
            <At at={reply} class="an-msg an-in"><span dir="auto">{answer}</span><time>9:01</time></At>
        </div>
    </>
)
