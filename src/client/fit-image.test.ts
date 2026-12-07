import { expect, test } from "bun:test"
import { IMAGE_MAX_BYTES, IMAGE_MAX_SIDE } from "../limits"
import { fitImage, RefusedImage, type Picture } from "./fit-image"

const file = (size: number, type = "image/jpeg") => new Blob([new Uint8Array(size)], { type })

/** A decoded picture whose encoding weighs `bytes(quality)`; records what was asked of it. */
const picture = (width: number, height: number, bytes: (quality: number) => number = () => 1000) => {
    const asked: [number, number, number][] = []
    let closed = false
    const p: Picture = {
        width,
        height,
        encode: async (w, h, quality) => (asked.push([w, h, quality]), file(bytes(quality))),
        close: () => void (closed = true),
    }
    return { open: async () => p, asked, closed: () => closed }
}

test("a picture within the limits is sent as it is", async () => {
    const original = file(IMAGE_MAX_BYTES, "image/png")
    const p = picture(IMAGE_MAX_SIDE, IMAGE_MAX_SIDE)
    expect(await fitImage(original, p.open)).toBe(original)
    expect(p.asked).toEqual([])
    expect(p.closed()).toBe(true)
})

test("a large picture is scaled down to the longest side allowed, keeping its shape", async () => {
    const wide = picture(4000, 3000)
    await fitImage(file(5_000_000), wide.open)
    expect(wide.asked[0]!.slice(0, 2)).toEqual([1024, 768])
    const tall = picture(3000, 4000)
    await fitImage(file(100), tall.open)
    expect(tall.asked[0]!.slice(0, 2)).toEqual([768, 1024])
})

test("a very thin picture keeps at least one pixel", async () => {
    const p = picture(10_000, 2)
    await fitImage(file(100), p.open)
    expect(p.asked[0]!.slice(0, 2)).toEqual([1024, 1])
})

test("a heavy picture is compressed without being enlarged", async () => {
    const p = picture(800, 600)
    const out = await fitImage(file(IMAGE_MAX_BYTES + 1, "image/png"), p.open)
    expect(p.asked[0]!.slice(0, 2)).toEqual([800, 600])
    expect(out.size).toBe(1000)
})

test("every accepted format within the limits is sent as it is", async () => {
    for (const type of ["image/jpeg", "image/png", "image/webp", "image/avif"]) {
        const original = file(100, type)
        expect(await fitImage(original, picture(10, 10).open)).toBe(original)
    }
})

test("another format is converted", async () => {
    const p = picture(10, 10)
    await fitImage(file(100, "image/gif"), p.open)
    expect(p.asked.length).toBe(1)
})

test("the quality drops until the result is within the size limit", async () => {
    const p = picture(2000, 2000, (q) => (q > 0.7 ? IMAGE_MAX_BYTES + 1 : IMAGE_MAX_BYTES))
    const out = await fitImage(file(5_000_000), p.open)
    expect(out.size).toBe(IMAGE_MAX_BYTES)
    expect(p.asked.map((a) => a[2])).toEqual([0.9, 0.8, 0.7])
})

test("a picture that stays too heavy is refused", async () => {
    const p = picture(2000, 2000, () => IMAGE_MAX_BYTES + 1)
    await expect(fitImage(file(5_000_000), p.open)).rejects.toEqual(new RefusedImage("too_big"))
    expect(p.closed()).toBe(true)
})

test("a file the browser cannot read is refused", async () => {
    const open = async (): Promise<Picture> => {
        throw new DOMException("The source image could not be decoded.", "InvalidStateError")
    }
    const refused = await fitImage(file(100), open).catch((e) => e)
    expect(refused).toBeInstanceOf(RefusedImage)
    expect(refused.reason).toBe("invalid")
})
