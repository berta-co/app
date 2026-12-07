// Animated mock-ups of using berta from Claude Code: shots with a caption each, one after the other. The guide and blog
// posts show it in parts (connect, pair, schedule), and walkthrough/animation-video.tsx records a video of each. Drawn on the server, moved by CSS
// (public/animation.css); public/animation.js only plays them when in view.
import { RotateCcw } from "lucide"
import type { Child } from "hono/jsx"
import { claudeCodeCommand } from "../connect"
import { GoogleIcon } from "../login"
import { Icon } from "../icons"
import type { Lang, Translation } from "../i18n"
import { langs } from "../i18n/langs"
import { At, Brand, BubbleTail, Browser, Chat, ChatList, CodeEntry, Command, FakeQr, Layer, Linked, LinkedDevices, Option, Phone, Prompt, Reply, Scanner, Tap, Terminal, Tool, Typed, typingTime } from "./mocks"
import type { AnimationName } from "./names"

export { ANIMATIONS, type AnimationName } from "./names"

type Words = Translation["animations"]
type Shot = { seconds: number; caption: string; draw: (at: number) => Child }

/** The code shown in the mock-ups. */
const CODE = "K7PM-4QXD"
/** Seconds a typed character takes: slow enough for a viewer who follows along. */
const ASK_TYPE = 0.045

/** Claude Code reads left to right; what is written in the page's language follows that language. */
type Dir = "ltr" | "rtl"

/** A terminal shot where the user asks and Claude calls a tool and answers; long enough to read the answer. */
const ask = (dir: Dir, caption: string, prompt: string, tool: string, answer: Child, read: number): Shot => {
    const asked = 1.2 + typingTime(prompt, ASK_TYPE)
    return {
        seconds: asked + 1.8 + read,
        caption,
        draw: (at) => (
            <Terminal>
                <Prompt text={prompt} at={at + 1.2} step={ASK_TYPE} dir={dir} />
                <Tool name={tool} at={at + asked + 0.8} />
                <Reply at={at + asked + 1.8} dir={dir}>{answer}</Reply>
            </Terminal>
        ),
    }
}

const linkedShot = (w: Words, dir: Dir): Shot => ({
    seconds: 4.5,
    caption: w.captions.linked,
    draw: (at) => (
        <Terminal>
            <Tool name="get_pairing_status" at={at + 0.8} />
            <Reply at={at + 1.8} dir={dir}><b>✅ {w.replies.linked}</b></Reply>
        </Terminal>
    ),
})

/** WhatsApp's way to "Link a device", the same for both methods. */
const menuShot = (w: Words): Shot => ({
    seconds: 7.5,
    caption: w.captions.menu,
    draw: (at) => (
        <Phone>
            <Layer from={at} to={at + 4.4}><ChatList menu={w.phone.menu} linked={w.phone.linkedDevices} open={at + 1.8} pick={at + 3.4} /></Layer>
            <Layer from={at + 4.4}><LinkedDevices title={w.phone.linkedDevices} button={w.phone.linkDevice} tap={at + 6.2} /></Layer>
        </Phone>
    ),
})

const pairQr = (w: Words, dir: Dir): Shot[] => [
    ask(dir, w.captions.askQr, w.prompts.qr, "pair_device", <>{w.replies.qr}<span class="an-link" dir="ltr">https://berta.co/dash?pair=12</span></>, 3.5),
    {
        seconds: 4.5,
        caption: w.captions.openQr,
        draw: (at) => (
            <Browser url="berta.co/dash?pair=12">
                <Brand />
                <At at={at + 1}><FakeQr /></At>
                <p>{w.scanWithPhone}</p>
            </Browser>
        ),
    },
    menuShot(w),
    {
        seconds: 6.5,
        caption: w.captions.scan,
        draw: (at) => (
            <Phone>
                <Layer from={at} to={at + 4}><Scanner title={w.phone.scanQr} other={w.phone.withNumber} found={at + 3} /></Layer>
                <Layer from={at + 4}><Linked title={w.phone.linkedDevices} done={w.phone.linked} at={at + 4.3} /></Layer>
            </Phone>
        ),
    },
    linkedShot(w, dir),
]

const pairCode = (w: Words, dir: Dir): Shot[] => [
    ask(dir, w.captions.askCode, w.prompts.code(w.phoneNumber), "pair_device", <>{w.replies.code}<strong class="an-big-code" dir="ltr">{CODE}</strong><small>{w.codeWarning}</small></>, 4.5),
    menuShot(w),
    {
        seconds: 4.5,
        caption: w.captions.withNumber,
        draw: (at) => (
            <Phone><Scanner title={w.phone.scanQr} other={w.phone.withNumber} tap={at + 2.8} /></Phone>
        ),
    },
    {
        seconds: 8,
        caption: w.captions.typeCode,
        draw: (at) => (
            <Phone>
                <Layer from={at} to={at + 5.8}><CodeEntry title={w.phone.enterCode} code={CODE} at={at + 1.4} step={0.45} /></Layer>
                <Layer from={at + 5.8}><Linked title={w.phone.linkedDevices} done={w.phone.linked} at={at + 6.1} /></Layer>
            </Phone>
        ),
    },
    linkedShot(w, dir),
]

/** Adding berta to Claude Code and signing in. */
const connect = (lang: Lang): Shot[] => {
    const t = langs[lang]
    const w = t.animations
    const command = claudeCodeCommand("https://berta.co/mcp")
    const ran = 1.2 + typingTime(command, ASK_TYPE) + 0.8
    return [
        {
            seconds: ran + 4.8,
            caption: w.captions.install,
            // In the shell: the server is added before Claude Code starts.
            draw: (at) => (
                <Terminal shell>
                    <Command text={command} at={at + 1.2} step={ASK_TYPE} />
                    <At at={at + ran} class="an-ran">✓ Added HTTP MCP server berta</At>
                    <Command text="claude" at={at + ran + 2} step={0.2} />
                </Terminal>
            ),
        },
        {
            seconds: 7,
            caption: w.captions.mcp,
            draw: (at) => (
                <Terminal>
                    <Prompt text="/mcp" at={at + 1.2} step={0.2} />
                    <Option at={at + 2.8} pick={at + 3.8}><b>berta</b> · needs authentication</Option>
                    <Option at={at + 4.4} pick={at + 5.4}>Authenticate</Option>
                </Terminal>
            ),
        },
        {
            seconds: 4.5,
            caption: w.captions.signIn,
            draw: (at) => (
                <Browser url="berta.co/login">
                    <Brand />
                    <span class="an-button an-light an-touch"><GoogleIcon />{t.login.withGoogle}<Tap at={at + 2.5} /></span>
                </Browser>
            ),
        },
        {
            seconds: 4.5,
            caption: w.captions.allow,
            draw: (at) => (
                <Browser url="berta.co/oauth/authorize">
                    <Brand />
                    <p dir="ltr"><b>Connect “Claude Code”?</b></p>
                    <span class="an-button an-touch">Allow<Tap at={at + 2.5} /></span>
                </Browser>
            ),
        },
        {
            seconds: 4,
            caption: w.captions.connected,
            draw: (at) => (
                <Terminal>
                    <Reply at={at + 0.8} dir={t.dir}><b>✅ {w.replies.connected}</b></Reply>
                </Terminal>
            ),
        },
    ]
}

/** Asking for Mom's yearly message, then its chat when it is sent. */
const schedule = (lang: Lang): Shot[] => {
    const t = langs[lang]
    const w = t.animations
    const prompt = w.prompts.schedule(w.message)
    const asked = 1.2 + typingTime(prompt, ASK_TYPE)
    return [
        {
            seconds: asked + 8,
            caption: w.captions.schedule,
            draw: (at) => (
                <Terminal>
                    <Prompt text={prompt} at={at + 1.2} step={ASK_TYPE} dir={t.dir} />
                    <Tool name="list_contacts" at={at + asked + 0.8} />
                    <Tool name="add_template" at={at + asked + 1.8} />
                    <Tool name="add_schedule" at={at + asked + 2.8} />
                    <Reply at={at + asked + 3.8} dir={t.dir}><b>🗓️ {w.replies.scheduled}</b></Reply>
                </Terminal>
            ),
        },
        {
            seconds: 8,
            caption: w.captions.delivered,
            draw: (at) => (
                <Phone><Chat name={`${w.mom} ❤️`} today={w.date} message={w.message} answer={w.momReply} at={at + 1.5} reply={at + 4} /></Phone>
            ),
        },
    ]
}

const SHOTS: Record<AnimationName, (lang: Lang) => Shot[]> = {
    connect,
    "pair-code": (lang) => pairCode(langs[lang].animations, langs[lang].dir),
    "pair-qr": (lang) => pairQr(langs[lang].animations, langs[lang].dir),
    schedule,
}

/** The story's parts, in order; pairing has two ways, so two videos. */
const PARTS: Record<AnimationName, number> = { connect: 1, "pair-code": 2, "pair-qr": 2, schedule: 3 }

/** The opening of a part's video. */
const title = (w: Words, part: number): Shot => ({
    seconds: 3.5,
    caption: "",
    draw: (at) => (
        <div class="an-title">
            <span class="an-crown">👑</span>
            <h2>{w.series}</h2>
            <At at={at + 0.7}>{w.part(part)}</At>
        </div>
    ),
})

/** The end of a part's video that another part follows. */
const continued = (w: Words): Shot => ({
    seconds: 4,
    caption: "",
    draw: (at) => (
        <p class="an-continued">
            <BubbleTail />
            {w.continued}
            {[0, 1, 2].map((i) => <span style={`--t:${(at + 1 + i * 0.45).toFixed(3)}s`}>.</span>)}
        </p>
    ),
})

/** Each shot with the second it starts at, and the length of all of them. */
export function timed(shots: Shot[]) {
    let at = 0
    const placed = shots.map((shot) => {
        const from = at
        at += shot.seconds
        return { ...shot, from }
    })
    return { shots: placed, length: at }
}

const Stage = ({ shots, lang }: { shots: Shot[]; lang: Lang }) => (
    <div class="an-stage" dir={langs[lang].dir} aria-hidden="true">
        {timed(shots).shots.map((s, i, all) => (
            // The first shot is there from the start, so a paused animation is not an empty box.
            <Layer from={i ? s.from : -1} to={i === all.length - 1 ? undefined : s.from + s.seconds} class="an-shot">
                {s.caption && <p class="an-caption"><span>{s.caption}</span></p>}
                <div class="an-scene">{s.draw(s.from)}</div>
            </Layer>
        ))}
    </div>
)

/** A video's stage, one part of the story, and its length in seconds. Scheduling is the last part. */
export const video = (lang: Lang, name: AnimationName) => {
    const w = langs[lang].animations
    const shots = [title(w, PARTS[name]), ...SHOTS[name](lang), ...(name === "schedule" ? [] : [continued(w)])]
    return { stage: <Stage shots={shots} lang={lang} />, length: timed(shots).length }
}

/** An animation on a page (which links /animation.css and /animation.js). Screen readers get its captions as a list. */
export const Animation = ({ name, lang }: { name: AnimationName; lang: Lang }) => {
    const t = langs[lang]
    const shots = SHOTS[name](lang)
    return (
        <figure class="an">
            <div class="an-box">
                <Stage shots={shots} lang={lang} />
                <button type="button" class="an-replay" aria-label={t.slideshow.replay}><Icon icon={RotateCcw} /></button>
            </div>
            <figcaption>
                {t.animations.titles[name]}
                <ol>{shots.map((s) => <li>{s.caption}</li>)}</ol>
            </figcaption>
        </figure>
    )
}
