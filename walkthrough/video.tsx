// bun walkthrough/video.tsx tutorial/chatgpt walkthrough/out/chatgpt.mp4 [assets/spring.in.my.step.mp3] [--feed]
// bun walkthrough/video.tsx tutorial/chatgpt walkthrough/out/chatgpt.pdf [--feed]
// Records a slideshow (a folder under public/ with slideshow.json) as a video (1920x1080, or 1080x1350 for a LinkedIn or Facebook feed with --feed; silent, or with background music): the real SlideShow
// component and player in headless Chrome, advanced as soon as each slide is done, captured with Chrome's screencast and
// encoded by ffmpeg. A `.pdf` output is the same video as a document (LinkedIn's carousel post): one page per slide,
// each as it looks when its animation is over, and the closing card.
import { mkdtemp, mkdir, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, resolve } from "node:path"
import { chromium, type Page } from "playwright-core"
import { recordedSlideshow, Slideshow } from "../src/slideshow"
import { DEFAULT_LANG, isLang, langs } from "../src/i18n/langs"

/** Seconds a finished slide stays before the next one, and the closing card. */
const HOLD_S = 3

/** ffmpeg's concat list: each frame lasts until the next one, the last until `end` (seconds). The demuxer ignores the
 * last duration unless its file is repeated. */
export function concatList(frames: { file: string; at: number }[], end: number): string {
    const lines = frames.map((f, i) => `file '${f.file}'\nduration ${((frames[i + 1]?.at ?? end) - f.at).toFixed(3)}\n`)
    return `ffconcat version 1.0\n${lines.join("")}file '${frames.at(-1)!.file}'\n`
}

/** Writes `out`: the video with `music` behind it, repeated or cut to the video's length and faded out at the end. */
export async function addMusic(video: string, music: string, out: string) {
    const length = Number(await Bun.$`ffprobe -v error -show_entries format=duration -of csv=p=0 ${video}`.text())
    const fade = Math.min(3, length)
    const filter = `loudnorm=I=-18:TP=-2,afade=t=out:st=${(length - fade).toFixed(3)}:d=${fade}`
    await Bun.$`ffmpeg -y -loglevel error -i ${video} -stream_loop -1 -i ${music} -map 0:v -map 1:a -c:v copy -af ${filter} -c:a aac -b:a 192k -ar 48000 -t ${length.toFixed(3)} -movflags +faststart ${out}`
}

/** The frame sizes, in pixels: `shot` is the screenshot's width, `caption` the caption's type size. */
export const FORMATS = {
    wide: { width: 1920, height: 1080, shot: 1152, caption: 32 },
    /** 4:5, the tallest a LinkedIn or Facebook feed shows. */
    feed: { width: 1080, height: 1350, shot: 1040, caption: 40 },
} as const
export type Format = (typeof FORMATS)[keyof typeof FORMATS]

/** The language of a slideshow folder under public/: `walkthrough/<lang>/<id>`; the English ones have no language part. */
export const folderLang = (folder: string) => folder.split("/").filter(isLang)[0] ?? DEFAULT_LANG

// The slide fills the frame: the screenshot above, its caption in large type below; no controls.
export const videoCss = ({ width, height, shot, caption }: Format) => `
html, body { margin: 0; width: ${width}px; height: ${height}px; overflow: hidden; background: #fff; }
.slideshow { width: ${width}px; height: ${height}px; margin: 0; }
.ss-viewport { height: ${height}px; border: 0; border-radius: 0; }
.ss-track { height: ${height}px; }
.slideshow .ss-slide { display: flex; flex-direction: column; justify-content: center; }
.ss-shot { width: ${shot}px; margin: 0 auto; flex: none; border: 1px solid var(--line); border-radius: 12px; }
.slideshow p.ss-caption { box-sizing: border-box; flex: none; height: ${height - (shot * 3) / 4 - (width > height ? 40 : 200)}px; display: block; align-content: center; width: 100%; max-width: 1600px; margin: 0 auto; padding: 0 40px; font-size: ${caption}px; line-height: 1.4; text-align: center; }
.ss-arrow, .ss-dots, .ss-replay { opacity: 0 !important; pointer-events: none; }
#end { position: fixed; inset: 0; z-index: 10; display: none; flex-direction: column; align-items: center; justify-content: center; gap: 32px; background: #fff; font-size: 72px; font-weight: 700; }
`

/** The document printed as the PDF: one picture per page, each page exactly the video's frame. */
export const pdfHtml = (images: string[], { width, height }: Format) =>
    `<!doctype html><meta charset="utf-8"><style>@page { size: ${width}px ${height}px; margin: 0; } body { margin: 0; } img { display: block; width: ${width}px; height: ${height}px; break-after: page; } img:last-child { break-after: auto; }</style>` +
    images.map((src) => `<img src="${src}" alt="">`).join("")

/** Long enough, with reduced motion, for the player to move to a slide and draw its final state. */
const SETTLE_MS = 800

/** Writes the PDF from a tab showing the first slide with reduced motion, where each slide is drawn finished at once. */
async function printSlides(tab: Page, slides: number, out: string, format: Format) {
    const pages: string[] = []
    const shoot = async () => {
        await Bun.sleep(SETTLE_MS)
        pages.push(`data:image/jpeg;base64,${(await tab.screenshot({ type: "jpeg", quality: 92 })).toString("base64")}`)
    }
    for (let i = 0; i < slides; i++) {
        if (i > 0) await tab.evaluate(`document.querySelector(".ss-next").click()`)
        await shoot()
    }
    await tab.evaluate(`document.getElementById("end").style.display = "flex"`)
    await shoot()
    await tab.setContent(pdfHtml(pages, format), { waitUntil: "load" })
    await tab.pdf({ path: resolve(out), width: `${format.width}px`, height: `${format.height}px`, printBackground: true })
}

async function record(folder: string, out: string, format: Format, music?: string) {
    const { width, height } = format
    const root = resolve(import.meta.dir, "..")
    const dir = resolve(root, "public", folder)
    const data = recordedSlideshow(await Bun.file(`${dir}/slideshow.json`).json())
    const lang = folderLang(folder)
    const page = String(
        <html lang={lang} dir={langs[lang].dir}>
            <head>
                <meta charset="utf-8" />
                <link rel="stylesheet" href="/style.css" />
                <style>{videoCss(format)}</style>
            </head>
            <body>
                <main>
                    <Slideshow data={data} base="/slides/" lang={lang} />
                </main>
                <div id="end">
                    <img src="/logo.svg" width="220" height="220" alt="" />
                    berta.co
                </div>
                <script src="/slideshow.js" defer></script>
            </body>
        </html>,
    )
    const server = Bun.serve({
        hostname: "127.0.0.1",
        port: 0,
        async fetch(req) {
            const path = new URL(req.url).pathname
            if (path === "/") return new Response(page, { headers: { "content-type": "text/html; charset=utf-8" } })
            const slide = /^\/slides\/([\w-]+\.avif)$/.exec(path)?.[1]
            const file = slide
                ? `${dir}/${slide}`
                : { "/style.css": "public/style.css", "/slideshow.js": "public/slideshow.js", "/doodle.svg": "public/doodle.svg", "/logo.svg": "logo.svg" }[path]
            return file ? new Response(Bun.file(resolve(root, file))) : new Response("Not found", { status: 404 })
        },
    })
    const tmp = await mkdtemp(`${tmpdir()}/slideshow-video-`)
    const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? "/usr/bin/google-chrome", headless: true })
    try {
        const pdf = out.endsWith(".pdf")
        const tab = await browser.newPage({ viewport: { width, height }, reducedMotion: pdf ? "reduce" : "no-preference" })
        await tab.goto(`http://127.0.0.1:${server.port}/`, { waitUntil: "networkidle" })
        // Every picture is decoded before the recording starts, so no slide appears empty.
        await tab.evaluate(`Promise.all([...document.images].map((i) => ((i.loading = "eager"), i.decode())))`)
        if (pdf) {
            await mkdir(dirname(resolve(out)), { recursive: true })
            await printSlides(tab, data.slides.length, out, format)
            console.log(`${folder}: ${data.slides.length + 1} pages -> ${out}`)
            return
        }

        const frames: { file: string; at: number }[] = []
        const writes: Promise<unknown>[] = []
        let first: number | undefined
        const cdp = await tab.context().newCDPSession(tab)
        cdp.on("Page.screencastFrame", ({ data, metadata, sessionId }) => {
            const time = metadata.timestamp!
            first ??= time
            const file = `${tmp}/${String(frames.length).padStart(6, "0")}.jpg`
            frames.push({ file, at: time - first })
            writes.push(Bun.write(file, Buffer.from(data, "base64")))
            cdp.send("Page.screencastFrameAck", { sessionId }).catch(() => {})
        })
        // Replays the first slide, so its animation is in the recording from its beginning.
        await cdp.send("Page.startScreencast", { format: "jpeg", quality: 92, maxWidth: width, maxHeight: height })
        await tab.evaluate(`document.querySelector(".ss-slide .ss-replay").click()`)
        for (const [i, slide] of data.slides.entries()) {
            const last = i === data.slides.length - 1
            // The player says a slide is done by pulsing the next arrow; the last one has none, so its timeline is timed.
            if (last) await Bun.sleep(Math.max(0, ...slide.timeline.map((e) => e.at + e.duration)))
            else await tab.locator(".ss-next.ss-attention").waitFor({ timeout: 60_000 })
            await Bun.sleep(HOLD_S * 1000)
            if (!last) await tab.evaluate(`document.querySelector(".ss-next").click()`)
        }
        await tab.evaluate(`document.getElementById("end").style.display = "flex"`)
        await Bun.sleep(HOLD_S * 1000)
        const end = Date.now() / 1000 - first!
        await cdp.send("Page.stopScreencast")
        await Promise.all(writes)

        await Bun.write(`${tmp}/list.txt`, concatList(frames, Math.max(end, frames.at(-1)!.at + HOLD_S)))
        await mkdir(dirname(resolve(out)), { recursive: true })
        await Bun.$`ffmpeg -y -loglevel error -f concat -safe 0 -i ${tmp}/list.txt -vf fps=30,format=yuv420p -c:v libx264 -crf 18 -movflags +faststart ${music ? `${tmp}/silent.mp4` : resolve(out)}`
        if (music) await addMusic(`${tmp}/silent.mp4`, resolve(music), resolve(out))
        console.log(`${folder}: ${data.slides.length} slides, ${frames.length} frames -> ${out}`)
    } finally {
        await browser.close()
        await server.stop(true)
        await rm(tmp, { recursive: true, force: true })
    }
}

if (import.meta.main) {
    const args = process.argv.slice(2)
    const [folder, out, music] = args.filter((a) => a !== "--feed")
    if (!folder || !out) throw new Error("usage: bun walkthrough/video.ts <slideshow folder under public/> <out.mp4|out.pdf> [music, mp4 only] [--feed]")
    await record(folder, out, args.includes("--feed") ? FORMATS.feed : FORMATS.wide, music)
}
