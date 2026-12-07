// bun walkthrough/animation-video.tsx connect|pair-code|pair-qr|schedule out.mp4 [assets/spring.in.my.step.mp3] [--feed] [--lang he] [--speed 1] [--at 3,12]
// Records one part of the animated story of src/animations (the same parts as the blog post), closed by the outro, as a
// 1920x1080 video (YouTube), or 1080x1350 with --feed (LinkedIn, Facebook). Headless Chrome is sought to each frame, so
// the result does not depend on the machine's speed; ffmpeg encodes it. --at saves PNG stills of those seconds of the
// animation (before --speed) instead (out is then the folder).
import { mkdir, rm } from "node:fs/promises"
import { dirname, resolve } from "node:path"
import { chromium, type Page } from "playwright-core"
import { ANIMATIONS, video } from "../src/animations"
import { DEFAULT_LANG, isLang, langs } from "../src/i18n/langs"
import { OUTRO_SECONDS, outroPage } from "./outro"
import { addMusic, FORMATS } from "./video"

const FPS = 30
/** Seconds every part's video lasts, the outro included: a part plays as much faster (or slower) than on the site as
 * that takes. */
const SECONDS = 30
/** Seconds the outro takes to push the part out, from the right like the shots (public/animation.css). */
const PUSH = 0.42
const root = resolve(import.meta.dir, "..")
/** Google's Noto Color Emoji as drawings (COLRv1), sharp at any size, unlike the bitmaps a system installs. Not
 * committed: walkthrough/README.md says where it is from. */
const EMOJI = "assets/Noto-COLRv1.ttf"
const FILES: Record<string, string> = { "/animation.css": "public/animation.css", "/doodle.svg": "public/doodle.svg", "/logo.svg": "logo.svg", "/emoji.ttf": EMOJI }
/** Emoji only: the font also has digits and signs that text must not take from it. In a <style>: no quotes. */
const EMOJI_FACE = "@font-face { font-family: an-emoji; src: url(/emoji.ttf); unicode-range: U+200D, U+2600-27BF, U+2B00-2BFF, U+FE0F, U+1F000-1FAFF; }"

/** Moves every animation of the page to `ms` from its start. */
export const seek = (page: Page, ms: number) => page.evaluate(`for (const a of document.getAnimations()) { a.pause(); a.currentTime = ${ms} }`)

/** Opens `body` (it links /animation.css) in headless Chrome, held at its start, and hands it to `use`. */
export async function onPage(body: string, viewport: { width: number; height: number }, use: (page: Page) => Promise<void>) {
    const server = Bun.serve({
        hostname: "127.0.0.1",
        port: 0,
        fetch(req) {
            const path = new URL(req.url).pathname
            if (path === "/") return new Response(`<!doctype html>${body}`, { headers: { "content-type": "text/html; charset=utf-8" } })
            const file = FILES[path]
            return file ? new Response(Bun.file(resolve(root, file))) : new Response("Not found", { status: 404 })
        },
    })
    const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? "/usr/bin/google-chrome", headless: true })
    try {
        const page = await browser.newPage({ viewport })
        await page.goto(`http://127.0.0.1:${server.port}/`, { waitUntil: "networkidle" })
        // A font is otherwise fetched when its first character shows, which is too late for that frame.
        await page.evaluate("Promise.all([...document.fonts].map((font) => font.load()))")
        await use(page)
    } finally {
        await browser.close()
        await server.stop(true)
    }
}

/** Saves a PNG of each of those seconds in the folder `out`. */
export async function stills(page: Page, out: string, at: number[]) {
    await mkdir(out, { recursive: true })
    // Forwards only: Chrome drops an animation without a fill once it is over.
    for (const second of at.toSorted((a, b) => a - b)) {
        await seek(page, second * 1000)
        await page.screenshot({ path: `${out}/${second}.png` })
    }
    console.log(`${at.length} stills -> ${out}`)
}

/** Writes `first`, `length` seconds long, to `out`, then pushed out by `second`. Both must come from `record`, at the
 * same size. */
async function join(first: string, second: string, length: number, out: string) {
    const filter = `xfade=transition=slideleft:duration=${PUSH}:offset=${(length - PUSH).toFixed(3)},format=yuv420p`
    await Bun.$`ffmpeg -y -loglevel error -i ${first} -i ${second} -filter_complex ${filter} -c:v libx264 -crf 18 -movflags +faststart ${out}`
}

/** Writes the page's first `length` seconds to the video `out`, played `speed` times faster. */
export async function record(page: Page, out: string, length: number, speed = 1) {
    await mkdir(dirname(resolve(out)), { recursive: true })
    const ffmpeg = Bun.spawn(["ffmpeg", "-y", "-loglevel", "error", "-f", "image2pipe", "-framerate", String(FPS), "-i", "-", "-vf", "format=yuv420p", "-c:v", "libx264", "-crf", "18", "-movflags", "+faststart", resolve(out)], { stdin: "pipe", stderr: "inherit" })
    const frames = Math.ceil((length / speed) * FPS)
    for (let i = 0; i < frames; i++) {
        await seek(page, (i * 1000 * speed) / FPS)
        ffmpeg.stdin.write(await page.screenshot({ type: "jpeg", quality: 94 }))
        await ffmpeg.stdin.flush()
    }
    await ffmpeg.stdin.end()
    if (await ffmpeg.exited) throw new Error("ffmpeg failed")
}

if (import.meta.main) {
    const args = process.argv.slice(2)
    const option = (name: string) => {
        const i = args.indexOf(name)
        return i < 0 ? undefined : args.splice(i, 2)[1]
    }
    const lang = option("--lang") ?? DEFAULT_LANG
    const at = option("--at")?.split(",").map(Number)
    const asked = option("--speed")
    const [part, out, music] = args.filter((a) => a !== "--feed")
    const name = ANIMATIONS.find((a) => a === part)
    if (!name || !out || !isLang(lang) || (asked !== undefined && !(Number(asked) > 0))) throw new Error(`usage: bun walkthrough/animation-video.tsx ${ANIMATIONS.join("|")} <out.mp4> [music] [--feed] [--lang he] [--speed 1] [--at 1,2]`)
    const format = args.includes("--feed") ? FORMATS.feed : FORMATS.wide
    const { stage, length } = video(lang, name)
    const speed = Number(asked ?? length / (SECONDS - OUTRO_SECONDS + PUSH))
    const body = String(
        <html lang={lang} dir={langs[lang].dir}>
            <head>
                <meta charset="utf-8" />
                <link rel="stylesheet" href="/animation.css" />
                <style>{`body { margin: 0; overflow: hidden; } ${EMOJI_FACE}`}</style>
            </head>
            <body>
                <div class="an-video an-paused">{stage}</div>
            </body>
        </html>,
    )
    if (!(await Bun.file(resolve(root, EMOJI)).exists())) throw new Error(`missing ${EMOJI}, see walkthrough/README.md`)
    if (at) await onPage(body, format, (page) => stills(page, out, at))
    else {
        const [main, outro, joined] = ["main", "outro", "joined"].map((part) => `${resolve(out)}.${part}.mp4`) as [string, string, string]
        await onPage(body, format, (page) => record(page, main, length, speed))
        await onPage(outroPage(lang), format, (page) => record(page, outro, OUTRO_SECONDS))
        // The recording is a whole number of frames long.
        await join(main, outro, Math.ceil((length / speed) * FPS) / FPS, music ? joined : resolve(out))
        if (music) await addMusic(joined, resolve(music), resolve(out))
        for (const file of [main, outro, joined]) await rm(file, { force: true })
        console.log(`${name} (${lang}): ${(length / speed + OUTRO_SECONDS - PUSH).toFixed(1)}s -> ${out}`)
    }
}
