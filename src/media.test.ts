import { expect, test } from "bun:test"
import sharp from "sharp"
import { config } from "../config"
import { CACHE_CONTROL, encodeImage, MEDIA_KEY, MediaError, mediaHash, mediaKey, mediaUrl, putPublic, toJpeg } from "./media"

const png = (w: number, h: number) => sharp({ create: { width: w, height: h, channels: 3, background: "#25D366" } }).png().toBuffer()
const brand = (b: Uint8Array) => Buffer.from(b.slice(4, 16)).toString("latin1")

test("a valid png becomes an AVIF", async () => {
    const out = await encodeImage(await png(600, 400))
    expect(brand(out)).toContain("ftypavif")
    expect(await sharp(out).metadata()).toMatchObject({ width: 600, height: 400 })
})

test("jpeg and webp are accepted", async () => {
    const src = sharp({ create: { width: 50, height: 50, channels: 3, background: "#fff" } })
    expect(brand(await encodeImage(await src.clone().jpeg().toBuffer()))).toContain("avif")
    expect(brand(await encodeImage(await src.clone().webp().toBuffer()))).toContain("avif")
})

test("rejects: too wide, too big, garbage, gif, pixel bomb", async () => {
    await expect(encodeImage(await png(1025, 10))).rejects.toBeInstanceOf(MediaError)
    await expect(encodeImage(await png(10, 1025))).rejects.toBeInstanceOf(MediaError)
    await expect(encodeImage(new Uint8Array(1_000_001))).rejects.toBeInstanceOf(MediaError)
    await expect(encodeImage(crypto.getRandomValues(new Uint8Array(500)))).rejects.toBeInstanceOf(MediaError)
    const gif = await sharp({ create: { width: 10, height: 10, channels: 3, background: "#fff" } }).gif().toBuffer()
    await expect(encodeImage(gif)).rejects.toBeInstanceOf(MediaError)
    // a real 1x1 png whose IHDR claims 30000x30000 (CRC fixed up): tiny file, huge declared pixel count
    const bomb = Buffer.from(await png(1, 1))
    bomb.writeUInt32BE(30000, 16)
    bomb.writeUInt32BE(30000, 20)
    bomb.writeUInt32BE(Bun.hash.crc32(bomb.subarray(12, 29)), 29)
    await expect(encodeImage(bomb)).rejects.toBeInstanceOf(MediaError)
})

const noise = (side: number) => sharp(crypto.getRandomValues(new Uint8Array(side * side * 3) as Uint8Array<ArrayBuffer>), { raw: { width: side, height: side, channels: 3 } }).png({ compressionLevel: 0 }).toBuffer()

const red = (w = 40, h = 20) => sharp({ create: { width: w, height: h, channels: 3, background: "#f00" } })

test("a plain AVIF within the limits is kept as it is", async () => {
    const input = await red().avif({ quality: 80 }).toBuffer()
    expect(Buffer.from(await encodeImage(input))).toEqual(input)
})

test("an AVIF with metadata is re-encoded without it", async () => {
    const input = await red().withExif({ IFD0: { Copyright: "secret" } }).avif().toBuffer()
    expect((await sharp(input).metadata()).exif).toBeDefined()
    const out = await encodeImage(input)
    expect((await sharp(out).metadata()).exif).toBeUndefined()
})

test("a 10-bit AVIF is re-encoded as 8-bit", async () => {
    const input = await red().avif({ bitdepth: 10 }).toBuffer()
    expect((await sharp(input).metadata()).bitsPerSample).toBe(10)
    expect((await sharp(await encodeImage(input)).metadata()).bitsPerSample).toBe(8)
})

test("an AVIF over the limits or cut short is rejected", async () => {
    await expect(encodeImage(await red(1025, 10).avif().toBuffer())).rejects.toMatchObject({ reason: "dimensions" })
    const full = await noise(200).then((n) => sharp(n).avif().toBuffer())
    await expect(encodeImage(full.subarray(0, full.length - 100))).rejects.toBeInstanceOf(MediaError)
})

test("images are encoded at effort 2", async () => {
    // 500 px of noise: under the upload limit, and the two efforts give different bytes
    const input = await noise(300)
    const at = (effort: number) => sharp(input).rotate().avif({ quality: 60, effort }).toBuffer()
    expect(await at(2)).not.toEqual(await at(4))
    expect(Buffer.from(await encodeImage(input))).toEqual(await at(2))
}, 30_000)

test("images are encoded one at a time (config.media.encodeConcurrency)", async () => {
    expect(config.media.encodeConcurrency).toBe(1)
    const done: string[] = []
    const slow = encodeImage(await noise(300)).then(() => done.push("slow"))
    const small = await png(8, 8)
    await Bun.sleep(30) // the big one is being encoded: on its own it takes far longer than this and the small one
    const quick = encodeImage(small).then(() => done.push("quick"))
    await Promise.all([slow, quick])
    expect(done).toEqual(["slow", "quick"])
})

test("a bad image does not stop the ones behind it", async () => {
    const full = await png(500, 500)
    const results = await Promise.allSettled([encodeImage(full.subarray(0, 100)), encodeImage(await png(20, 20))])
    expect(results.map((r) => r.status)).toEqual(["rejected", "fulfilled"])
})

test("EXIF orientation is applied", async () => {
    const jpg = await sharp({ create: { width: 80, height: 40, channels: 3, background: "#fff" } }).jpeg().withMetadata({ orientation: 6 }).toBuffer()
    expect(await sharp(await encodeImage(jpg)).metadata()).toMatchObject({ width: 40, height: 80 })
})

test("truncated image is rejected", async () => {
    const full = await png(500, 500)
    await expect(encodeImage(full.subarray(0, 100))).rejects.toBeInstanceOf(MediaError)
})

test("the name is the first 16 Base62 characters of the SHA-256 of the bytes, plus the type", () => {
    // sha256("abc") = ba7816bf...15ad, padded to 43 Base62 digits (0-9, A-Z, a-z)
    const hash = mediaHash(new TextEncoder().encode("abc"))
    expect(hash).toMatch(/^[0-9A-Za-z]{16}$/)
    expect(mediaHash(new TextEncoder().encode("abc"))).toBe(hash)
    expect(mediaHash(new TextEncoder().encode("abd"))).not.toBe(hash)
    expect(mediaKey({ hash, type: "avif" })).toBe(`${hash}.avif`)
    expect(mediaKey({ hash, type: "avif" })).toMatch(MEDIA_KEY)
    expect(mediaUrl({ hash, type: "jpg" })).toBe(`https://media.berta.co/${hash}.jpg`)
})

test("uploads are cacheable forever", async () => {
    const seen: { method: string; url: string; headers: Headers }[] = []
    const server = Bun.serve({ port: 0, fetch: (r) => (seen.push({ method: r.method, url: r.url, headers: new Headers(r.headers) }), new Response("")) })
    try {
        await putPublic(new Bun.S3Client({ endpoint: `http://localhost:${server.port}`, bucket: "b", accessKeyId: "a", secretAccessKey: "s" }), "k.avif", new Uint8Array([1]))
        const r = seen[0]!
        expect([r.method, r.headers.get("cache-control"), r.headers.get("content-type")]).toEqual(["PUT", CACHE_CONTROL, "image/avif"])
        expect(new URL(r.url).searchParams.get("X-Amz-Signature")).toBeTruthy()
    } finally {
        server.stop(true)
    }
})

test("toJpeg turns the stored AVIF into a JPEG of the same size", async () => {
    const png = await sharp({ create: { width: 40, height: 30, channels: 3, background: "#3a7" } }).png().toBuffer()
    const jpeg = await toJpeg(await encodeImage(png))
    const meta = await sharp(jpeg).metadata()
    expect([meta.format, meta.width, meta.height]).toEqual(["jpeg", 40, 30])
})

test("size and dimension errors state the actual numbers", async () => {
    await expect(encodeImage(new Uint8Array(3_400_000))).rejects.toThrow("image is 3.4 MB; the maximum is 1 MB")
    await expect(encodeImage(await png(1500, 100))).rejects.toThrow("image is 1500×100 px; the maximum is 1024×1024 px")
})

test("a photo larger than the limit is refused for its size in pixels, and every refusal names its reason", async () => {
    const reason = (input: Uint8Array) => encodeImage(input).then(() => "accepted", (e: MediaError) => e.reason)
    await expect(encodeImage(await png(3000, 2000))).rejects.toThrow("image is 3000×2000 px; the maximum is 1024×1024 px")
    expect(await reason(await png(3000, 2000))).toBe("dimensions")
    expect(await reason(new Uint8Array(1_000_001))).toBe("too_big")
    expect(await reason(await sharp({ create: { width: 10, height: 10, channels: 3, background: "#fff" } }).gif().toBuffer())).toBe("format")
    expect(await reason(Buffer.from("nope"))).toBe("invalid")
})
