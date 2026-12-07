// Template images: validation + AVIF encoding (sharp; Bun.Image cannot encode AVIF on Linux) and the object store client (Cloudflare R2).
import PQueue from "p-queue"
import sharp, { type Metadata } from "sharp"
import { config } from "../config"
import { IMAGE_MAX_BYTES, IMAGE_MAX_SIDE } from "./limits"

/** A bad upload (400 on the web, a tool error on MCP). The message is English; the web UI words `reason` itself. */
export class MediaError extends Error {
    readonly status = 400
    constructor(
        message: string,
        readonly reason: "too_big" | "format" | "dimensions" | "invalid" = "invalid",
    ) {
        super(message)
    }
}

const FORMATS = new Set(["jpeg", "png", "webp"])
const encodes = new PQueue({ concurrency: config.media.encodeConcurrency })

/** An AVIF that is already as we would store one: a single 8-bit picture without metadata. */
const isPlainAvif = (input: Uint8Array, m: Metadata) =>
    Buffer.from(input.subarray(4, 12)).toString("latin1") === "ftypavif" && (m.pages ?? 1) === 1 && m.bitsPerSample === 8 && !m.exif && !m.xmp && !m.iptc

/** Validates (size, format, resolution) and returns AVIF, upright and stripped of metadata: a plain AVIF as it is, anything else re-encoded. Never resizes. */
export async function encodeImage(input: Uint8Array): Promise<Uint8Array> {
    if (input.byteLength > IMAGE_MAX_BYTES) throw new MediaError(`image is ${(input.byteLength / 1_000_000).toFixed(1)} MB; the maximum is ${IMAGE_MAX_BYTES / 1_000_000} MB`, "too_big")
    try {
        // The header only, without the pixel limit: with it, a large photo would be reported as unreadable.
        const meta = await sharp(input, { limitInputPixels: false }).metadata()
        // "heif" covers AVIF (compressed with AV1) and HEIC, which is not accepted.
        const avif = meta.format === "heif" && meta.compression === "av1"
        if (!avif && (!meta.format || !FORMATS.has(meta.format))) throw new MediaError("image must be a JPEG, PNG, WebP or AVIF", "format")
        const rotated = (meta.orientation ?? 1) >= 5
        const w = rotated ? meta.height : meta.width
        const h = rotated ? meta.width : meta.height
        if (!w || !h || w > IMAGE_MAX_SIDE || h > IMAGE_MAX_SIDE) throw new MediaError(`image is ${w ?? "?"}×${h ?? "?"} px; the maximum is ${IMAGE_MAX_SIDE}×${IMAGE_MAX_SIDE} px`, "dimensions")
        const img = sharp(input, { limitInputPixels: IMAGE_MAX_SIDE * IMAGE_MAX_SIDE, pages: 1 })
        return await encodes.add(async () => {
            if (!isPlainAvif(input, meta)) return img.rotate().avif({ quality: 60, effort: 2 }).toBuffer()
            await img.stats() // decodes it all: a broken file is refused here, not at send time
            return input
        })
    } catch (e) {
        if (e instanceof MediaError) throw e
        throw new MediaError("not a valid image")
    }
}

/** The stored AVIF as a JPEG for WhatsApp, which does not display AVIF images (the server accepts them, the phone shows nothing). */
export async function toJpeg(avif: Uint8Array): Promise<Uint8Array> {
    return await sharp(avif).jpeg({ quality: 90 }).toBuffer()
}

export const MEDIA_TYPES = ["avif", "jpg", "png", "webp"] as const
export type MediaType = (typeof MEDIA_TYPES)[number]
/** What a `media` row points at: the object `<hash>.<type>`. The name follows from the bytes, so an object never changes. */
export type MediaRef = { hash: string; type: MediaType }

const CONTENT_TYPES: Record<MediaType, string> = { avif: "image/avif", jpg: "image/jpeg", png: "image/png", webp: "image/webp" }
/** Safe because a name is never reused for other bytes. */
export const CACHE_CONTROL = "public, max-age=31536000, immutable"
export const MEDIA_KEY = new RegExp(`^[0-9A-Za-z]{16}\\.(${MEDIA_TYPES.join("|")})$`)

const BASE62 = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz"
/** The first 16 characters of the Base62 SHA-256 of the stored bytes (43 digits when padded). */
export function mediaHash(body: Uint8Array): string {
    let n = BigInt("0x" + new Bun.CryptoHasher("sha256").update(body).digest("hex"))
    let out = ""
    while (out.length < 43) {
        out = BASE62[Number(n % 62n)] + out
        n /= 62n
    }
    return out.slice(0, 16)
}

export const mediaKey = (m: MediaRef) => `${m.hash}.${m.type}`
export const mediaUrl = (m: MediaRef) => `${config.media.publicBaseUrl}/${mediaKey(m)}`

/** The object store (Cloudflare R2). Swappable for tests. */
export type Space = {
    put(key: string, body: Uint8Array): Promise<void>
    /** null if the object does not exist. */
    get(key: string): Promise<Uint8Array | null>
    delete(key: string): Promise<void>
    list(prefix: string): Promise<{ key: string; lastModified: Date }[]>
}

/** Upload with permanent caching. Bun's S3Client cannot set Cache-Control, so the header goes on a presigned PUT. */
export async function putPublic(client: Bun.S3Client, key: string, body: Uint8Array): Promise<void> {
    const type = CONTENT_TYPES[key.slice(key.lastIndexOf(".") + 1) as MediaType]
    const url = client.presign(key, { method: "PUT", expiresIn: 60 })
    const res = await fetch(url, { method: "PUT", body: new Uint8Array(body), headers: { "content-type": type, "cache-control": CACHE_CONTROL } })
    if (!res.ok) throw new Error(`media upload failed: ${res.status} ${(await res.text()).slice(0, 300)}`)
}

export function s3Space(
    options: Bun.S3Options = {
        endpoint: config.media.endpoint,
        bucket: config.media.bucket,
        region: config.media.region,
        accessKeyId: process.env.R2_ACCESS_KEY_ID,
        secretAccessKey: process.env.R2_SECRET,
    },
): Space {
    const client = new Bun.S3Client(options)
    return {
        put: (key, body) => putPublic(client, key, body),
        get: async (key) => {
            const f = client.file(key)
            if (!(await f.exists())) return null
            return new Uint8Array(await f.arrayBuffer())
        },
        delete: (key) => client.delete(key),
        list: async (prefix) => {
            const out: { key: string; lastModified: Date }[] = []
            let token: string | undefined
            do {
                const r = await client.list({ prefix, continuationToken: token })
                for (const o of r.contents ?? []) out.push({ key: o.key, lastModified: new Date(o.lastModified ?? 0) })
                token = r.isTruncated ? r.nextContinuationToken : undefined
            } while (token)
            return out
        },
    }
}

let current: Space | undefined
export const space: Space = {
    put: (k, b) => (current ??= s3Space()).put(k, b),
    get: (k) => (current ??= s3Space()).get(k),
    delete: (k) => (current ??= s3Space()).delete(k),
    list: (p) => (current ??= s3Space()).list(p),
}
/** Tests: replace the Space (pass undefined to go back to the real one). */
export const setSpace = (s: Space | undefined) => void (current = s)

/** In-memory Space for tests. */
export function memorySpace(): Space & { objects: Map<string, { body: Uint8Array; lastModified: Date }> } {
    const objects = new Map<string, { body: Uint8Array; lastModified: Date }>()
    return {
        objects,
        put: async (k, body) => void objects.set(k, { body, lastModified: new Date() }),
        get: async (k) => objects.get(k)?.body ?? null,
        delete: async (k) => void objects.delete(k),
        list: async (p) => [...objects].filter(([k]) => k.startsWith(p)).map(([key, v]) => ({ key, lastModified: v.lastModified })),
    }
}
