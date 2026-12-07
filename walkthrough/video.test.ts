import { expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { addMusic, concatList, folderLang, FORMATS, pdfHtml, videoCss } from "./video"

test("each frame lasts until the next one", () => {
    expect(concatList([{ file: "a.jpg", at: 0 }, { file: "b.jpg", at: 0.5 }], 2)).toBe(
        "ffconcat version 1.0\nfile 'a.jpg'\nduration 0.500\nfile 'b.jpg'\nduration 1.500\nfile 'b.jpg'\n",
    )
})

// A 3 s silent picture and a 10 s tone, made by ffmpeg: the result keeps the picture's length and gets the sound.
test("background music is cut to the video's length", async () => {
    const dir = await mkdtemp(`${tmpdir()}/video-test-`)
    try {
        await Bun.$`ffmpeg -loglevel error -f lavfi -i color=size=64x64:rate=30:duration=3 -pix_fmt yuv420p ${dir}/v.mp4`
        await Bun.$`ffmpeg -loglevel error -f lavfi -i sine=frequency=440:duration=10 ${dir}/m.mp3`
        await addMusic(`${dir}/v.mp4`, `${dir}/m.mp3`, `${dir}/out.mp4`)
        const info = (await Bun.$`ffprobe -v error -show_entries stream=codec_type,duration -of json ${dir}/out.mp4`.json()) as { streams: { codec_type: string; duration: string }[] }
        expect(info.streams.map((s) => s.codec_type).sort()).toEqual(["audio", "video"])
        for (const s of info.streams) expect(Number(s.duration)).toBeCloseTo(3, 0)
    } finally {
        await rm(dir, { recursive: true, force: true })
    }
})

test("the feed format is 4:5 and its screenshot fits the frame", () => {
    expect(FORMATS.wide).toMatchObject({ width: 1920, height: 1080 })
    expect(FORMATS.feed).toMatchObject({ width: 1080, height: 1350 })
    for (const f of Object.values(FORMATS)) {
        expect(f.shot).toBeLessThanOrEqual(f.width)
        expect((f.shot * 3) / 4).toBeLessThan(f.height) // the screenshots are 4:3, and the caption goes below
        expect(videoCss(f)).toContain(`width: ${f.width}px; height: ${f.height}px`)
    }
})

test("the video is in the language of the slideshow's folder", () => {
    expect(folderLang("walkthrough/he/schedule")).toBe("he")
    expect(folderLang("tutorial/chatgpt")).toBe("en")
})

test("the PDF has one page per picture, each the size of the video's frame", () => {
    const html = pdfHtml(["a.jpg", "b.jpg"], FORMATS.feed)
    expect(html.match(/<img /g)).toHaveLength(2)
    expect(html).toContain("@page { size: 1080px 1350px; margin: 0; }")
    expect(html).toContain("break-after: page")
})
